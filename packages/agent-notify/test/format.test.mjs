import assert from "node:assert/strict";
import { test } from "node:test";
import { notification, question } from "../core/events.mjs";
import { render } from "../core/format.mjs";
import { formatPages, send } from "../core/telegram.mjs";

function styled({ text, entities }, type) {
  return entities.filter((span) => span.type === type)
    .map(({ offset, length }) => text.slice(offset, offset + length));
}

test("the Telegram payload styles headings, inline code, fenced code and the absolute path", async () => {
  const cwd = "/home/team/<dev> & ops/`repo`";
  const source = 'if (x < 3 && y > 5) {\n  log("**literal**");\n}';
  const message = [
    "## Checks", "- 🚀 **Passed** in `app.js`", "", "```js", source, "```", "<b>literal</b>",
  ].join("\n");
  let payload;
  await send({ botToken: "example", targets: [{ id: "42", name: "chatId" }] },
    render(notification("Codex", "finish", { cwd, message })), async (_, options) => {
      payload = JSON.parse(options.body);
      return Response.json({ ok: true });
    });
  assert.equal(payload.parse_mode, undefined);
  assert.deepEqual(styled(payload, "bold"), ["✅ Finished", "Checks", "Passed"]);
  assert.deepEqual(styled(payload, "italic"), ["Codex"]);
  assert.deepEqual(styled(payload, "code"), ["app.js"]);
  assert.deepEqual(styled(payload, "blockquote"), [cwd]);
  assert.deepEqual(styled(payload, "pre"), [source]);
  assert.equal(payload.entities.find((span) => span.type === "pre").language, "js");
  assert.ok(payload.text.includes("• 🚀 Passed in app.js"));
  assert.ok(payload.text.endsWith(`<b>literal</b>\n\n${cwd}`));
});

test("questions emphasize prompts and keep choices readable", () => {
  const result = render(notification("Pi", "question", {
    questions: [question("Which target?", ["Use `main`", "Cancel"]), question("Continue?")],
  }));
  assert.deepEqual(styled(result, "bold"), ["❓ Question", "Which target?", "Continue?"]);
  assert.deepEqual(styled(result, "code"), ["main"]);
  assert.match(result.text, /Which target\?\n• Use main\n• Cancel\n\nContinue\?$/);
});

test("permission names and errors are easy to distinguish from replies", () => {
  const event = (kind, message) => render(notification("OpenCode", kind, { message }));
  assert.deepEqual(styled(event("permission", "shell"), "code"), ["shell"]);
  assert.deepEqual(styled(event("failed", "Access denied"), "blockquote"), ["Access denied"]);
  const trace = "Error\n  at main (app.js:17)";
  assert.deepEqual(styled(event("failed", trace), "pre"), [trace]);
});

test("code spanning pages keeps its language and offsets after continuation labels", () => {
  const code = "🚀<&>".repeat(2000);
  const cwd = "/work/long reply";
  const result = render(notification("Copilot", "finish", { message: "```js\n" + code + "\n```", cwd }));
  const pages = formatPages(result);
  assert.equal(pages.length, 3);
  for (const [index, page] of pages.entries()) {
    assert.ok(page.text.length <= 4096);
    assert.equal(page.entities.find((span) => span.type === "pre").language, "js");
    if (index) assert.deepEqual(styled(page, "italic"), [`↪️ Continued ${index + 1}/3`]);
    assert.deepEqual(styled(page, "blockquote"), index === 2 ? [cwd] : []);
    let end = 0;
    for (const { offset, length } of page.entities) {
      assert.ok(offset >= end && length > 0);
      end = offset + length;
      assert.ok(end <= page.text.length);
    }
  }
  assert.equal(pages.flatMap((page) => styled(page, "pre")).join(""), code);
});
