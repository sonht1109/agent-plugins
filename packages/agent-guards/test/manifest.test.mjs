// Run: node --test test/manifest.test.mjs
// Checks that the manifests agree and that each path in them exists.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(ROOT, "../..");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const pkg = read(path.join(ROOT, "package.json"));
const plugin = read(path.join(ROOT, ".claude-plugin/plugin.json"));

const exists = (rel) => assert.ok(fs.existsSync(path.join(ROOT, rel)), `missing: ${rel}`);

test("plugin.json has the same name part and version as package.json", () => {
  assert.equal(plugin.version, pkg.version);
  assert.equal(`@sonht1109/${plugin.name}`, pkg.name);
  assert.deepEqual(pkg.dependencies ?? {}, {});
});

test("the marketplace lists the plugin at this folder", () => {
  const market = read(path.join(REPO, ".claude-plugin/marketplace.json"));
  const entry = market.plugins.find((p) => p.name === plugin.name);
  assert.ok(entry);
  assert.equal(path.resolve(REPO, entry.source), ROOT);
});

test("every path in exports, bin, files, and pi.extensions exists", () => {
  for (const [key, target] of Object.entries(pkg.exports)) {
    if (key.includes("*")) {
      const dir = path.dirname(target);
      const ext = path.extname(target);
      exists(dir);
      assert.ok(
        fs.readdirSync(path.join(ROOT, dir)).some((f) => f.endsWith(ext)),
        `no ${ext} file in ${dir}`,
      );
    } else {
      exists(target);
    }
  }
  for (const target of Object.values(pkg.bin)) exists(target);
  for (const target of pkg.files) exists(target);
  for (const target of pkg.pi.extensions) exists(target);
  assert.ok(pkg.keywords.includes("pi-package"));
});

test("every script in hooks.json exists", () => {
  const hooks = read(path.join(ROOT, "hooks/hooks.json")).hooks;
  const scripts = new Set();
  for (const groups of Object.values(hooks)) {
    for (const group of groups) {
      for (const hook of group.hooks) {
        for (const m of hook.command.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/g)) {
          scripts.add(m[1]);
        }
      }
    }
  }
  assert.equal(hooks.PreToolUse.length, 1);
  assert.deepEqual([...scripts].sort(), [
    "adapters/claude/secretmask.mjs", "adapters/claude/session-start.mjs", "bin/global-node.sh",
  ]);
  assert.equal(pkg.exports["./agentignore"], undefined);
  for (const script of scripts) exists(script);
});
