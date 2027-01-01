// Run: node --test test/paths.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  agyHooksFile,
  configDir,
  copilotHooksFile,
  copilotLauncherDir,
  globalFile,
  masterKeyFile,
  packageRoot,
  stateDir,
} from "../core/paths.mjs";

const ENV = [
  "HOME",
  "AGENT_GUARDS_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "SECRETMASK_STATE_DIR",
  "XDG_CACHE_HOME",
  "COPILOT_HOME",
];
const saved = {};
beforeEach(() => {
  for (const name of ENV) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  process.env.HOME = "/home/u";
});
afterEach(() => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

// Each row: [env, expected config dir, expected state dir].
const CASES = [
  [{}, "/home/u/.config/agent-guards", "/home/u/.cache/agent-guards/secretmask"],
  [
    { XDG_CONFIG_HOME: "/xdg/config", XDG_CACHE_HOME: "/xdg/cache" },
    "/xdg/config/agent-guards",
    "/xdg/cache/agent-guards/secretmask",
  ],
  [
    { XDG_CONFIG_HOME: "relative", XDG_CACHE_HOME: "relative" },
    "/home/u/.config/agent-guards",
    "/home/u/.cache/agent-guards/secretmask",
  ],
  [
    {
      AGENT_GUARDS_CONFIG_DIR: "/custom/config",
      XDG_CONFIG_HOME: "/xdg/config",
      SECRETMASK_STATE_DIR: "/custom/state",
      XDG_CACHE_HOME: "/xdg/cache",
    },
    "/custom/config",
    "/custom/state",
  ],
];

for (const [env, config, state] of CASES) {
  test(`config and state dirs with ${JSON.stringify(env)}`, () => {
    Object.assign(process.env, env);
    assert.equal(configDir(), config);
    assert.equal(globalFile("secretmask.config.json"), path.join(config, "secretmask.config.json"));
    assert.equal(stateDir(), state);
  });
}

test("master key uses the data directory independently of config and cache", () => {
  process.env.XDG_DATA_HOME = "relative";
  assert.equal(masterKeyFile(), "/home/u/.local/share/agent-guards/master.key");
  process.env.XDG_DATA_HOME = "/private/data";
  assert.equal(masterKeyFile(), "/private/data/agent-guards/master.key");
});

test("Copilot launcher paths follow $COPILOT_HOME", () => {
  assert.equal(copilotLauncherDir(), "/home/u/.copilot/hooks/agent-guards");
  assert.equal(copilotHooksFile(), "/home/u/.copilot/hooks/agent-guards.json");
  process.env.COPILOT_HOME = "/opt/copilot";
  assert.equal(copilotHooksFile(), "/opt/copilot/hooks/agent-guards.json");
});

test("the agy hooks file is the shared agy config in the home folder", () => {
  assert.equal(agyHooksFile(), "/home/u/.gemini/config/hooks.json");
});

test("the package root is the folder of the package.json", () => {
  const expected = path.resolve(import.meta.dirname, "..");
  assert.equal(packageRoot(), expected);
});
