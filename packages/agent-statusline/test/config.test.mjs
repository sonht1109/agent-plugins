import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gitCommandsFor, loadConfig, loadPresets, normalizeConfig, presetConfig } from "../core/config.mjs";
import { cacheDir, claudeSettingsFile, configFile } from "../core/paths.mjs";
import { widgetSpec } from "../core/widgets/registry.mjs";
import { fixture, renderConfig, tempDir } from "./helpers.mjs";

// The same shape as a pi-footer.json written by pi-footer 0.5.1. The values are fake.
const PI_FOOTER_CONFIG = {
  version: 1,
  enabled: true,
  preset: "default",
  lines: [
    [
      {
        id: "cwd-a",
        type: "cwd",
        enabled: true,
        options: {
          raw: false,
          icon: "",
          fg: "blue",
          bg: "default",
          bold: false,
          cwdDisplayStyle: "default",
          segments: 2,
        },
      },
      {
        id: "branch-a",
        type: "git-branch",
        enabled: true,
        options: { hideWhenEmpty: false, gitBranchDisplayStyle: "default", surroundLeft: "", surroundRight: "" },
      },
    ],
    [
      {
        id: "bar-a",
        type: "context-bar",
        enabled: true,
        options: { contextBarMode: "default", contextWarningPercent: 70 },
      },
    ],
    [
      { id: "mp-a", type: "model-provider", enabled: true, options: { fg: "cyan" } },
      { id: "tv-a", type: "text-verbosity", enabled: true, options: { fg: "cyan" } },
      { id: "cost-a", type: "cost", enabled: true, options: { costFormatStyle: "default", showSubscription: false } },
    ],
  ],
  separator: "dot",
  separatorFg: "default",
  separatorBg: "default",
  iconMode: "nerd",
  minimalist: false,
  terminal: { widthMode: "full", colorLevel: "ansi256" },
  extensionStatusRow: { hiddenKeys: [], knownKeys: ["usage"] },
};

test("config: a pi-footer config loads with its lines and options", () => {
  const config = normalizeConfig(PI_FOOTER_CONFIG);
  assert.deepEqual(
    config.lines.map((line) => line.map((w) => w.type)),
    [["cwd", "git-branch"], ["context-bar"], ["model-provider", "text-verbosity", "cost"]],
  );
  assert.equal(config.lines[0][0].id, "cwd-a");
  assert.equal(config.lines[0][0].options.segments, 2);
  assert.equal(config.separator, "dot");
  assert.equal(config.terminal.colorLevel, "ansi256");
  assert.deepEqual(config.extensionStatusRow, { enabled: true, hiddenKeys: [] });
  assert.deepEqual(config.unknownTypes, []);
});

test("config: missing options get defaults and values that are not valid are replaced", () => {
  const config = normalizeConfig({
    lines: [
      [
        { type: "cwd", options: { fg: "purple", segments: 99, bold: "yes" } },
        { type: "context-bar", options: { contextBarMode: "huge", warningFg: "nope" } },
        { type: "model" },
      ],
    ],
    separator: "zigzag",
    terminal: { colorLevel: "16m", widthMode: "half" },
  });
  const [cwd, bar, model] = config.lines[0];
  assert.equal(cwd.options.fg, "blue");
  assert.equal(cwd.options.segments, 8);
  assert.equal(cwd.options.bold, false);
  assert.equal(bar.options.contextBarMode, "default");
  assert.equal(bar.options.warningFg, "yellow");
  assert.equal(model.options.fg, "cyan");
  assert.equal(model.enabled, true);
  assert.equal(config.separator, "dot");
  assert.deepEqual(config.terminal, { widthMode: "full", colorLevel: "ansi256" });
});

test("config: unknown widget types and items without a type are skipped", () => {
  const config = normalizeConfig({ lines: [[{ type: "weather" }, { options: {} }, "x", { type: "model" }]] });
  assert.deepEqual(
    config.lines[0].map((w) => w.type),
    ["model"],
  );
  assert.deepEqual(config.unknownTypes, ["weather"]);
});

test("config: iconMode is read, but icons are always Nerd Font icons", () => {
  const input = { iconMode: "emoji", lines: [[{ type: "model" }]] };
  assert.equal(normalizeConfig(input).iconMode, "emoji");
  assert.deepEqual(renderConfig(fixture("full"), input), ["\u{f06a9} Opus 5.5"]);
});

test("config: a missing file gives the default preset, a bad file also gives an error", () => {
  const dir = tempDir();
  const missing = loadConfig(path.join(dir, "none.json"));
  assert.equal(missing.source, "default");
  assert.equal(missing.error, undefined);
  const types = (config) => config.lines.map((line) => line.map((w) => w.type));
  assert.deepEqual(types(missing.config), types(presetConfig()));
  fs.writeFileSync(path.join(dir, "bad.json"), "{ nope");
  const bad = loadConfig(path.join(dir, "bad.json"));
  assert.equal(bad.source, "default");
  assert.match(bad.error, /bad JSON/);
  assert.ok(bad.config.lines.flat().length > 0);
});

test("config: every preset loads, with known widget types that have data in all tools", () => {
  for (const name of Object.keys(loadPresets())) {
    const config = presetConfig(name);
    assert.ok(config.lines.flat().length > 0, name);
    for (const widget of config.lines.flat()) {
      const spec = widgetSpec(widget.type);
      assert.ok(spec && !spec.tools, `${name}: ${widget.type}`);
    }
  }
});

test("config: gitCommandsFor lists only the commands of enabled widgets", () => {
  const config = normalizeConfig({
    lines: [
      [{ type: "git-branch" }, { type: "git-status" }, { type: "git-diff", enabled: false }, { type: "git-root" }],
    ],
  });
  assert.deepEqual(gitCommandsFor(config), ["status", "root"]);
  assert.deepEqual(gitCommandsFor(normalizeConfig({ lines: [[{ type: "model" }]] })), []);
});

test("paths: env values win, a relative XDG value is ignored", () => {
  const home = os.homedir();
  assert.equal(configFile({ AGENT_STATUSLINE_CONFIG: "/x/c.json" }), "/x/c.json");
  assert.equal(configFile({ XDG_CONFIG_HOME: "/xdg" }), "/xdg/agent-statusline/config.json");
  assert.equal(configFile({ XDG_CONFIG_HOME: "rel" }), path.join(home, ".config", "agent-statusline", "config.json"));
  assert.equal(cacheDir({ XDG_CACHE_HOME: "/cache" }), "/cache/agent-statusline");
  assert.equal(cacheDir({}), path.join(home, ".cache", "agent-statusline"));
  assert.equal(claudeSettingsFile({ CLAUDE_CONFIG_DIR: "/c" }), "/c/settings.json");
  assert.equal(claudeSettingsFile({}), path.join(home, ".claude", "settings.json"));
});
