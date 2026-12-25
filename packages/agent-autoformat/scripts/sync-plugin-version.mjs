// Copy the package version into .claude-plugin/plugin.json.
// npm runs this file as the "version" script during `npm version`.
import fs from "node:fs";

const root = new URL("../", import.meta.url);
const { version } = JSON.parse(
  fs.readFileSync(new URL("package.json", root), "utf8"),
);
const file = new URL(".claude-plugin/plugin.json", root);
const plugin = JSON.parse(fs.readFileSync(file, "utf8"));
plugin.version = version;
fs.writeFileSync(file, `${JSON.stringify(plugin, null, 2)}\n`);
console.log(`plugin.json version: ${version}`);
