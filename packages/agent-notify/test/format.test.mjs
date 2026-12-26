import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { notification, question } from "../core/events.mjs";
import { render } from "../core/format.mjs";
import { formatPages, send } from "../core/telegram.mjs";

function styled({ text, entities }, type) {
  return entities.filter((span) => span.type === type)
    .map(({ offset, length }) => text.slice(offset, offset + length));
}

test("an empty or unavailable hostname leaves the heading intact", (t) => {
  const host = t.mock.method(os, "hostname", () => "  ");
  const event = notification("Codex", "finish", { message: "Done" });
  assert.equal(render(event).text, "✅ Finished · Codex\n\nDone");
  host.mock.mockImplementation(() => { throw new Error("unavailable"); });
  assert.equal(render(event).text, "✅ Finished · Codex\n\nDone");
});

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
  assert.deepEqual(styled(payload, "code"), [os.hostname(), "app.js"]);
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
  assert.deepEqual(styled(result, "code"), [os.hostname(), "main"]);
  assert.match(result.text, /Which target\?\n• Use main\n• Cancel\n\nContinue\?$/);
});

test("permission names and errors are easy to distinguish from replies", () => {
  const event = (kind, message) => render(notification("OpenCode", kind, { message }));
  assert.deepEqual(styled(event("permission", "shell"), "code"), [os.hostname(), "shell"]);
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

test("templates can style several fields together and insert each value literally", (t) => {
  t.mock.method(os, "hostname", () => "devbox");
  const cwd = "/tmp/**literal**/`repo`/{hostname}";
  const result = render(notification("Pi", "finish", {
    cwd, message: "**Done** with `{cwd}`",
  }), {
    icons: { finish: "🎉{source}" },
    format: "**{icon} {label}** · *{source}*\n> **{hostname} · {cwd}**\n\n{body}",
  });
  assert.equal(result.text, `🎉{source} Finished · Pi\ndevbox · ${cwd}\n\nDone with {cwd}`);
  assert.deepEqual(styled(result, "bold"), ["🎉{source} Finished", `devbox · ${cwd}`, "Done"]);
  assert.deepEqual(styled(result, "italic"), ["Pi"]);
  assert.deepEqual(styled(result, "blockquote"), [`devbox · ${cwd}`]);
  assert.deepEqual(styled(result, "code"), ["{cwd}"]);
});

test("cwd has no implicit style in a custom template", () => {
  const cwd = "/tmp/📁";
  const event = notification("Codex", "finish", { cwd });
  for (const [format, type] of [
    ["{cwd}", null], ["**{cwd}**", "bold"], ["*{cwd}*", "italic"],
    ["`{cwd}`", "code"], ["> {cwd}", "blockquote"],
  ]) {
    assert.deepEqual(render(event, { format }), {
      text: cwd, entities: type ? [{ type, offset: 0, length: cwd.length }] : [],
    });
  }
});

test("icons override only selected events and can be hidden with an empty string", () => {
  const icons = { question: "🤔", permission: "", failed: "🚫" };
  for (const [kind, heading] of [
    ["question", "🤔 Question"], ["permission", "Permission needed"],
    ["failed", "🚫 Failed"], ["finish", "✅ Finished"],
  ]) {
    const result = render(notification("Pi", kind), { icons });
    assert.deepEqual(styled(result, "bold"), [heading]);
  }
});

test("absent fields drop their lines, with a label fallback for an empty alert", (t) => {
  t.mock.method(os, "hostname", () => "");
  const event = notification("Pi", "finish");
  const format = "**{icon} {label}**\n🖥 `{hostname}`\n\n{body}\n\n> **{cwd}**\n\n*{source}*";
  const result = render(event, { format, icons: { finish: "" } });
  assert.equal(result.text, "Finished\n\nPi");
  assert.deepEqual(styled(result, "bold"), ["Finished"]);
  assert.deepEqual(styled(result, "italic"), ["Pi"]);
  assert.deepEqual(render(event, { format: "{body}" }), { text: "Finished", entities: [] });
});

test("body retains prompts, choices and code even with an incompatible wrapper", () => {
  const event = notification("Pi", "question", {
    questions: [question("Choose", ["Use `main`", "Other"])],
  });
  const result = render(event, { format: "> {body}" });
  assert.equal(result.text, "Choose\n• Use main\n• Other");
  assert.deepEqual(styled(result, "bold"), ["Choose"]);
  assert.deepEqual(styled(result, "code"), ["main"]);
  assert.deepEqual(styled(result, "blockquote"), []);
});

test("nested quote and bold entities are clipped on both sides of a page break", () => {
  const body = "🧪".repeat(2500);
  const event = notification("Codex", "finish", { message: body });
  const pages = formatPages(render(event, { format: "> **{body}**" }));
  assert.equal(pages.length, 2);
  for (const type of ["blockquote", "bold"]) {
    assert.equal(pages.flatMap((page) => styled(page, type)).join(""), body);
  }
});
