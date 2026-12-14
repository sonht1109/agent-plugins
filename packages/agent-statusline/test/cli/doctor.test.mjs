import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { doctor, FONT_GLYPHS } from "../../cli/doctor.mjs";
import { tempDir } from "../helpers.mjs";

function sandbox({ config, statusLine }) {
  const base = tempDir("agent-statusline-doctor-");
  const env = {
    PATH: process.env.PATH,
    HOME: base,
    CLAUDE_CONFIG_DIR: path.join(base, ".claude"),
    XDG_CONFIG_HOME: path.join(base, ".config"),
    XDG_CACHE_HOME: path.join(base, ".cache"),
  };
  if (config) {
    const file = path.join(env.XDG_CONFIG_HOME, "agent-statusline", "config.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config));
  }
  if (statusLine) {
    fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
    fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, "settings.json"), JSON.stringify({ statusLine }));
  }
  return env;
}

test("doctor: warns about icon mode, unknown types, and pi colors, and lists the pi and OpenCode widgets", () => {
  const env = sandbox({
    config: {
      iconMode: "emoji",
      lines: [
        [
          { type: "text-verbosity", enabled: true },
          { type: "active-tools", enabled: false },
          { type: "copilot-quota", enabled: true },
          { type: "weather" },
          { type: "model", options: { fg: "pi:dim" } },
        ],
      ],
    },
  });
  const { lines, warnings } = doctor({ env, runs: 1 });
  const text = warnings.join("\n");
  assert.match(text, /iconMode "emoji" is ignored/);
  assert.ok(lines.some((l) => l.trim() === "text-verbosity: data only in pi and OpenCode"));
  assert.ok(lines.some((l) => l.trim() === "copilot-quota: data only in Copilot CLI"));
  assert.doesNotMatch(lines.join("\n"), /active-tools/);
  assert.match(text, /unknown widget type "weather"/);
  assert.match(text, /"pi:dim" shows as "brightBlack"/);
  assert.ok(lines.some((l) => /^render +1 runs: min \d+ ms, max \d+ ms$/.test(l)));
  assert.ok(lines.some((l) => l.includes("no statusLine")));
});

test("doctor: warns when our statusLine points to a missing script or an older copy", () => {
  const old = path.join(tempDir("agent-statusline-old-"), "agent-statusline");
  fs.mkdirSync(path.join(old, "bin"), { recursive: true });
  fs.writeFileSync(path.join(old, "bin", "render.mjs"), "");
  fs.writeFileSync(path.join(old, "package.json"), JSON.stringify({ version: "0.0.1" }));
  for (const [script, line, warning] of [
    [
      "/gone/node_modules/@sonht1109/agent-statusline/bin/render.mjs",
      /: ok, version unknown$/,
      "does not exist: /gone/node_modules/@sonht1109/agent-statusline/bin/render.mjs",
    ],
    [
      path.join(old, "bin", "render.mjs"),
      /: ok, version 0\.0\.1$/,
      "the claude copy is 0.0.1, older than agent-statusline",
    ],
  ]) {
    const env = sandbox({ statusLine: { type: "command", command: `node "${script}"` } });
    const { lines, warnings } = doctor({ env, runs: 0 });
    const claude = lines.find((l) => l.startsWith("claude"));
    assert.match(claude, line);
    assert.ok(
      warnings.some((w) => w.includes(warning)),
      warnings.join("\n"),
    );
  }
});

test("doctor: no warnings for a clean setup", () => {
  const env = sandbox({ config: { lines: [[{ type: "model" }]] } });
  const { lines, warnings } = doctor({ env, runs: 1 });
  assert.deepEqual(warnings, []);
  assert.ok(lines.some((l) => l.startsWith("config") && l.endsWith(": ok")));
  assert.ok(lines.some((l) => l.startsWith("font") && FONT_GLYPHS.every((g) => l.includes(g))));
});
