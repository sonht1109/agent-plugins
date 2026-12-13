import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { stripAnsi } from "../core/colors.mjs";
import { buildData } from "../core/data.mjs";
import { createLiveStatusline } from "../core/live.mjs";
import { fixture, NOW, tempDir } from "./helpers.mjs";

const GIT = { branch: "main", sha: null, root: null, staged: 0, unstaged: 0, untracked: 0 };

function setup(config) {
  const dir = tempDir();
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify({ separator: "space", ...config }));
  const env = { AGENT_STATUSLINE_CONFIG: file, XDG_CACHE_HOME: path.join(dir, "cache") };
  return { file, env };
}

test("live: git and runtime data come in the background, then onUpdate asks for a new render", async () => {
  const { env } = setup({
    lines: [
      [
        { type: "model", options: { raw: true } },
        { type: "git-branch", options: { raw: true } },
        { type: "runtime", options: { raw: true, style: "default" } },
      ],
    ],
  });
  let calls = 0;
  let updates = 0;
  let updated;
  const done = new Promise((resolve) => (updated = resolve));
  const getRuntime = async (cwd, withVersion) => {
    calls += 1;
    assert.equal(withVersion, true);
    return { name: "node", version: "v24.1.0", icon: "", color: "pi:success" };
  };
  const getGit = async (cwd, needed) => {
    calls += 1;
    assert.deepEqual(needed, ["status"]);
    return { ...GIT, isRepo: true };
  };
  const live = createLiveStatusline({ env, getGit, getRuntime, onUpdate: () => ++updates === 2 && updated() });
  const data = buildData(fixture("full"), {}, NOW);

  assert.deepEqual(live.render(data, { colorLevel: "none" }), ["Opus 5.5"]);
  await done;
  assert.deepEqual(live.render(data, { colorLevel: "none" }), ["Opus 5.5 main node v24.1.0"]);
  assert.equal(calls, 2);
});

test("live: a config change is read again, and pi theme colors use themeFg", async () => {
  const { file, env } = setup({ lines: [[{ type: "model", options: { raw: true, fg: "pi:dim" } }]] });
  const live = createLiveStatusline({ env });
  const data = buildData(fixture("full"), {}, NOW);
  const themeFg = (name, text) => `<${name}>${text}`;
  assert.deepEqual(live.render(data, { colorLevel: "ansi256", themeFg, now: NOW }), ["<dim>Opus 5.5"]);
  assert.match(live.render(data, { colorLevel: "ansi256", now: NOW })[0], /\x1b\[90mOpus 5\.5/);

  fs.writeFileSync(file, JSON.stringify({ enabled: false }));
  assert.equal(live.enabled(NOW + 500), true, "the file is checked at most once each second");
  assert.equal(live.enabled(NOW + 1500), false);
  assert.deepEqual(live.render(data, { now: NOW + 1500 }).map(stripAnsi), []);
});
