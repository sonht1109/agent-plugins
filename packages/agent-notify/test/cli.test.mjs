import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfig } from "../core/config.mjs";
import { notification } from "../core/events.mjs";
import { render } from "../core/format.mjs";
import { pages, send } from "../core/telegram.mjs";

const cli = fileURLToPath(new URL("../bin/agent-notify.mjs", import.meta.url));
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "agent-notify-"));
  const env = { HOME: home, PATH: "/usr/bin:/bin" };
  const config = join(home, ".config/agent-notify/config.json");
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
  return { home, env, config, run };
}

test("config supports literal values and exact variable references, fails closed, never prints keys", () => {
  const { config, run, env } = fixture();
  assert.equal(run("init").status, 0);
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.throws(() => loadConfig(config, {}), /botToken/);
  env.TELEGRAM_BOT_TOKEN = "value-from-environment";
  env.TELEGRAM_CHAT_ID = "-123";
  assert.equal(loadConfig(config, env).botToken, env.TELEGRAM_BOT_TOKEN);
  const doctor = run("doctor");
  assert.equal(doctor.status, 0);
  assert.doesNotMatch(doctor.stdout + doctor.stderr, /value-from-environment|-123/);
  const raw = { botToken: "literal", chatId: "${MY_CHAT}", events: ["question"] };
  writeFileSync(config, JSON.stringify(raw));
  run("init");
  assert.deepEqual(loadConfig(config, { MY_CHAT: "42" }), {
    botToken: "literal", targets: [{ name: "chatId", id: "42" }], events: ["question"],
  });
  for (const invalid of ["bad", "null", "[]", '{"enabled":"false"}', '{"events":["shutdown"]}']) {
    writeFileSync(config, invalid);
    assert.throws(() => loadConfig(config, env));
  }
  writeFileSync(config, JSON.stringify({ enabled: false }));
  assert.deepEqual(loadConfig(config), { events: [] });
  assert.match(run("test").stdout, /disabled/);
});

test("doctor checks format and icon settings without printing template contents", () => {
  const { config, run } = fixture();
  run("init");
  const save = (options) => writeFileSync(config, JSON.stringify({ botToken: "abc", chatId: "123", ...options }));
  save({ format: "private-text **{label}**", icons: { finish: "private-icon" } });
  const result = run("doctor");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Message format custom/);
  assert.match(result.stdout, /Custom icons finish/);
  assert.doesNotMatch(result.stdout, /private/);
  for (const format of [false, "", "  ", "{private-unknown}"]) {
    save({ format });
    assert.throws(() => loadConfig(config), /format/);
  }
  for (const icons of [null, [], "!", { done: "!" }, { finish: 1 }, { failed: "a\nb" }]) {
    save({ icons });
    assert.throws(() => loadConfig(config), /icons/);
  }
});

test("channels work alone, alongside a chat, and only once for matching IDs", async () => {
  const { config, run } = fixture();
  assert.equal(run("init").status, 0);
  const env = { TELEGRAM_BOT_TOKEN: "test", TELEGRAM_CHANNEL_ID: "@updates" };
  assert.deepEqual(loadConfig(config, env).targets, [{ name: "channelId", id: "@updates" }]);
  const settings = (values) => {
    writeFileSync(config, JSON.stringify({ bot_token: "test", ...values }));
    return loadConfig(config, env);
  };
  assert.throws(() => settings({ channel_id: "${UNSET}" }), /channelId/);
  assert.deepEqual(settings({ channel_id: -100123 }).targets, [{ name: "channelId", id: "-100123" }]);
  assert.deepEqual(settings({ chatId: "-100123", channelId: -100123 }).targets, [{ name: "chatId", id: "-100123" }]);
  const both = settings({ chat_id: "42", channel_id: "${TELEGRAM_CHANNEL_ID}" });
  const sent = [];
  await assert.rejects(send(both, "Finished", async (_, options) => {
    const { chat_id, text } = JSON.parse(options.body);
    sent.push([chat_id, text]);
    return Response.json({ ok: chat_id !== "@updates" });
  }), /delivery failed for channelId/);
  assert.deepEqual(sent, [["42", "Finished"], ["@updates", "Finished"]]);
});

test("send test and its alias resolve shell variables and report safe per-destination errors", () => {
  const { home, env, config, run } = fixture();
  const mock = join(home, "telegram.mjs");
  const output = join(home, "requests.jsonl");
  writeFileSync(mock, `import { appendFileSync } from "node:fs";
    globalThis.fetch = async (url, options) => {
      const body = JSON.parse(options.body);
      appendFileSync(${JSON.stringify(output)}, JSON.stringify(body) + "\\n");
      if (body.chat_id === "blocked") {
        return Response.json({ ok: false, error_code: 403, description: url }, { status: 403 });
      }
      if (body.chat_id === "offline") throw new Error(url);
      return Response.json({ ok: true });
    };`);
  env.NODE_OPTIONS = "--import=" + pathToFileURL(mock).href;
  assert.equal(run("init").status, 0);
  assert.match(run("--help").stdout, /agent-notify send test/);
  writeFileSync(config, JSON.stringify({ botToken: "$BOT", chatId: "$TELEGRAM_CHAT_ID", channel_id: "${CHANNEL}" }));
  env.BOT = "test-bot";
  assert.equal(run("send", "test").status, 1);
  env.TELEGRAM_CHAT_ID = "4321";
  assert.equal(run("send", "wrong").status, 1);
  assert.equal(existsSync(output), false);
  for (const args of [["send", "test"], ["test"]]) {
    const result = run(...args);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Test sent to chatId/);
    assert.doesNotMatch(result.stdout, /4321|test-bot/);
  }
  const requests = readFileSync(output, "utf8").trim().split("\n").map(JSON.parse);
  const expected = `agent-notify · Test message · ${hostname()}\n\n${process.cwd()}`;
  assert.deepEqual(requests.map(({ chat_id, text }) => [chat_id, text]), [["4321", expected], ["4321", expected]]);
  assert.equal(run("send", "test", "--long").status, 0);
  const pages = readFileSync(output, "utf8").trim().split("\n").slice(2).map(JSON.parse);
  assert.equal(pages.length, 2);
  assert.ok(pages.every((page) => page.text.length <= 4096 && page.entities.some((e) => e.type === "pre")));
  assert.equal(pages[0].entities.some((e) => e.type === "blockquote"), false);
  assert.match(pages[1].text, /^↪️ Continued 2\/2/);
  const quote = pages[1].entities.at(-1);
  assert.equal(quote.type, "blockquote");
  assert.equal(pages[1].text.slice(quote.offset, quote.offset + quote.length), process.cwd());
  writeFileSync(config, JSON.stringify({
    ...read(config), format: "**{icon} {label}**\n> **{cwd}**", icons: { test: "🧪" },
  }));
  assert.equal(run("send", "test").status, 0);
  const custom = JSON.parse(readFileSync(output, "utf8").trim().split("\n").at(-1));
  assert.equal(custom.text, `🧪 agent-notify\n${process.cwd()}`);
  assert.deepEqual(custom.entities.map((e) => e.type), ["bold", "blockquote", "bold"]);
  for (const [channel, expected] of [["blocked", /channelId.*403/], ["offline", /channelId.*network/]]) {
    env.CHANNEL = channel;
    const result = run("send", "test");
    assert.equal(result.status, 1);
    assert.match(result.stderr, expected);
    assert.doesNotMatch(result.stderr + result.stdout, /4321|blocked|offline|test-bot|api\.telegram/);
  }
});

test("install all is repeatable, preserves other hooks, and removes only managed entries", () => {
  const { home, config, run } = fixture();
  const filename = (name) => join(home, name);
  const claude = filename(".claude/settings.json");
  mkdirSync(filename(".claude"));
  const user = { type: "command", command: "existing" };
  const original = { theme: "dark", hooks: { Stop: [{ hooks: [user] }] } };
  writeFileSync(claude, JSON.stringify(original));
  const codex = filename(".codex/hooks.json");
  const agy = filename(".gemini/config/hooks.json");
  const copilot = filename(".copilot/hooks/agent-notify.json");
  const pi = filename(".pi/agent/extensions/agent-notify.js");
  const opencode = filename(".config/opencode/plugins/agent-notify.js");
  const files = [claude, codex, agy, copilot, pi, opencode];
  assert.equal(run("install", "all").status, 0);
  const contents = () => files.map((file) => readFileSync(file, "utf8"));
  const first = contents();
  assert.equal(run("install", "all").status, 0);
  assert.deepEqual(contents(), first);
  assert.equal(read(claude).hooks.Stop.length, 2);
  assert.equal(read(claude).hooks.Notification[0].matcher, "permission_prompt");
  assert.equal(read(claude).hooks.PermissionRequest, undefined);
  assert.equal(read(copilot).hooks.notification[0].matcher, "permission_prompt");
  assert.equal(read(agy)["agent-notify"].Stop[0].type, "command");
  assert.equal(read(agy)["agent-notify"].PreToolUse[0].matcher, "ask_question");
  const edited = read(codex);
  assert.match(edited.hooks.PreToolUse[0].matcher, /request_user_input_async/);
  edited.hooks.PermissionRequest[0].hooks.push(user);
  writeFileSync(codex, JSON.stringify(edited));
  assert.equal(run("uninstall", "all").status, 0);
  assert.deepEqual(read(claude), original);
  assert.deepEqual(read(codex), { hooks: { PermissionRequest: [{ hooks: [user] }] } });
  for (const file of [agy, copilot, pi, opencode]) assert.equal(existsSync(file), false);
  assert.ok(existsSync(config));
});

test("Claude upgrade removes only the notifier's legacy PermissionRequest handler", () => {
  const { home, run } = fixture();
  const file = join(home, ".claude/settings.json");
  mkdirSync(join(home, ".claude"));
  const old = { type: "command", command: "'node' '/pkg/bin/hook.mjs' claude PermissionRequest --agent-notify" };
  const user = { type: "command", command: "existing" };
  writeFileSync(file, JSON.stringify({ hooks: { PermissionRequest: [{ hooks: [old, user] }] } }));
  assert.equal(run("install", "claude").status, 0);
  assert.deepEqual(read(file).hooks.PermissionRequest, [{ hooks: [user] }]);
  assert.equal(read(file).hooks.Notification[0].matcher, "permission_prompt");
});

test("update runs npm once and refreshes only installed hooks and extensions", () => {
  const { home, config, env, run } = fixture();
  env.PATH = home;
  writeFileSync(join(home, "npm"), '#!/bin/sh\necho "$@" >> "$HOME/calls"\n', { mode: 0o755 });
  assert.equal(run("install", "all").status, 0);
  writeFileSync(config, "preserve these settings");
  const files = [
    ".claude/settings.json", ".codex/hooks.json", ".copilot/hooks/agent-notify.json",
    ".gemini/config/hooks.json", ".pi/agent/extensions/agent-notify.js", ".config/opencode/plugins/agent-notify.js",
  ].map((path) => join(home, path));
  const contents = () => files.map((file) => readFileSync(file, "utf8"));
  const current = contents();
  for (const [i, file] of files.entries()) {
    writeFileSync(file, current[i].replaceAll("/bin/hook.mjs", "/old/bin/hook.mjs")
      .replace("/adapters/", "/old/adapters/"));
  }
  const stale = contents();
  assert.equal(run("update", "codex", "--skip-global").status, 0);
  stale[1] = current[1];
  assert.deepEqual(contents(), stale);
  const result = run("update");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(contents(), current);
  assert.equal(run("update", "--skip-global", "all").status, 0);
  assert.deepEqual(contents(), current);
  assert.equal(readFileSync(config, "utf8"), "preserve these settings");
  assert.equal(readFileSync(join(home, "calls"), "utf8"), "i -g @sonht1109/agent-notify@latest\n");
});

test("the replacement CLI refreshes the selected tool after npm succeeds", () => {
  const { home, env } = fixture();
  const copy = join(home, "package");
  cpSync(new URL("../", import.meta.url), copy, { recursive: true });
  const bin = join(copy, "bin/agent-notify.mjs");
  env.PATH = home;
  writeFileSync(join(home, "npm"), `#!/bin/sh
echo 'console.log(process.argv.slice(2).join(" "))' > "$HOME/package/bin/agent-notify.mjs"
`, { mode: 0o755 });
  const result = spawnSync(process.execPath, [bin, "update", "pi"], { env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "update pi --skip-global");
});

test("update skips missing and unmanaged targets and validates arguments before npm", () => {
  const { home, config, env, run } = fixture();
  env.PATH = home;
  writeFileSync(join(home, "npm"), '#!/bin/sh\necho called > "$HOME/calls"\n', { mode: 0o755 });
  assert.match(run("update", "--help").stdout, /agent-notify update .*--skip-global/);
  for (const args of [["unknown"], ["--invalid"], ["claude", "codex"]]) {
    assert.equal(run("update", ...args).status, 1);
  }
  mkdirSync(join(home, ".claude"));
  const file = join(home, ".claude/settings.json");
  const original = '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"mine"}]}]}}';
  writeFileSync(file, original);
  env.PI_CODING_AGENT_DIR = home;
  mkdirSync(join(home, "extensions"));
  const extension = join(home, "extensions/agent-notify.js");
  writeFileSync(extension, "mine");
  const result = run("update", "--skip-global");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/skipped/g)?.length, 6, result.stdout);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(readFileSync(extension, "utf8"), "mine");
  assert.equal(existsSync(config), false);
  assert.equal(existsSync(join(home, ".codex")), false);
  assert.equal(existsSync(join(home, "calls")), false);
});

test("update continues after npm and tool failures and migrates legacy Claude hooks", () => {
  const { home, env, run } = fixture();
  env.PATH = home;
  writeFileSync(join(home, "npm"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
  assert.equal(run("install", "all").status, 0);
  const claude = join(home, ".claude/settings.json");
  const user = { type: "command", command: "mine" };
  const old = { type: "command", command: "'node' '/old/bin/hook.mjs' claude PermissionRequest --agent-notify" };
  writeFileSync(claude, JSON.stringify({ hooks: { PermissionRequest: [{ hooks: [old, user] }] } }));
  const codex = join(home, ".codex/hooks.json");
  writeFileSync(codex, "{bad");
  const result = run("update", "all");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /npm .*failed/);
  assert.match(result.stderr, /codex .*invalid JSON/);
  assert.match(result.stdout, /opencode already current/);
  assert.deepEqual(read(claude).hooks.PermissionRequest, [{ hooks: [user] }]);
  assert.equal(read(claude).hooks.Notification[0].matcher, "permission_prompt");
  assert.equal(readFileSync(codex, "utf8"), "{bad");
});

test("update preserves another live checkout and refuses npx before running npm", () => {
  const { home, env, run } = fixture();
  env.PATH = home;
  const copy = join(home, "another user's checkout");
  cpSync(new URL("../", import.meta.url), copy, { recursive: true });
  const invoke = (root, ...args) => spawnSync(process.execPath, [join(root, "bin/agent-notify.mjs"), ...args],
    { env, encoding: "utf8" });
  assert.equal(invoke(copy, "install", "all").status, 0);
  const result = run("update", "--skip-global");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/another package/g)?.length, 6, result.stdout);
  const cache = join(home, "_npx", "copy");
  cpSync(copy, cache, { recursive: true });
  const refused = invoke(cache, "update");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /npx cache/);
});

test("bad settings and existing extensions are left untouched", () => {
  const { home, run } = fixture();
  for (const [tool, dir, name] of [["codex", ".codex", "hooks.json"], ["pi", ".pi/agent/extensions", "agent-notify.js"]]) {
    mkdirSync(join(home, dir), { recursive: true });
    const file = join(home, dir, name);
    writeFileSync(file, "unmanaged");
    assert.equal(run("install", tool).status, 1);
    assert.equal(readFileSync(file, "utf8"), "unmanaged");
  }
  const file = join(home, ".codex/hooks.json");
  writeFileSync(file, '{"hooks":{"Stop": []}}');
  assert.equal(run("uninstall", "codex").status, 0);
  assert.equal(readFileSync(file, "utf8"), '{"hooks":{"Stop": []}}');
  writeFileSync(file, '{"hooks":null}');
  assert.equal(run("install", "codex").status, 1);
  assert.equal(readFileSync(file, "utf8"), '{"hooks":null}');
});

test("installed Codex command sends selected events via a worker without making a decision", async () => {
  const { home, run, env, config } = fixture();
  const mock = join(home, "mock.mjs");
  const result = join(home, "sent.json");
  writeFileSync(mock, `import { writeFileSync } from "node:fs";
    globalThis.fetch = async (url, options) => {
      writeFileSync(${JSON.stringify(result)}, options.body);
      return Response.json({ok: true});
    };`);
  env.NODE_OPTIONS = "--import=" + pathToFileURL(mock).href;
  run("install", "codex");
  writeFileSync(config, JSON.stringify({ botToken: "test", channel_id: -1234, events: ["permission", "question"] }));
  const hooks = read(join(home, ".codex/hooks.json")).hooks;
  const invoke = (event, input) => {
    const command = hooks[event][0].hooks[0].command;
    const res = spawnSync(command, { shell: true, env, input, encoding: "utf8", timeout: 3000 });
    assert.equal(res.status, 0);
    assert.equal(res.stdout, "{}");
    assert.equal(res.stderr, "");
  };
  invoke("Stop", "bad JSON");
  invoke("Stop", JSON.stringify({ hook_event_name: "Stop", last_assistant_message: "muted" }));
  const transcript_path = join(home, "rollout.jsonl");
  writeFileSync(transcript_path, JSON.stringify({
    type: "turn_context", payload: { turn_id: "t", approvals_reviewer: "user", approval_policy: "on-request" },
  }));
  invoke("PermissionRequest", JSON.stringify({
    hook_event_name: "PermissionRequest", tool_name: "Bash", turn_id: "t", transcript_path,
  }));
  for (let i = 0; i < 100 && !existsSync(result); i++) await delay(20);
  assert.equal(read(result).chat_id, "-1234");
  assert.equal(read(result).text, `🔐 Permission needed · Codex · ${hostname()}\n\nBash`);
  writeFileSync(config, JSON.stringify({
    ...read(config), format: "{icon} *{source}*\n{body}", icons: { question: "💬" },
  }));
  const tool = "request_user_input_async";
  assert.match(tool, new RegExp(`^(?:${hooks.PreToolUse[0].matcher})$`));
  invoke("PreToolUse", JSON.stringify({
    hook_event_name: "PreToolUse", tool_name: tool,
    tool_input: { questions: [{ title: "Continue?", options: ["Yes", "No"] }] },
  }));
  for (let i = 0; i < 100 && !readFileSync(result, "utf8").includes("Continue?"); i++) await delay(20);
  assert.equal(read(result).text, "💬 Codex\nContinue?\n• Yes\n• No");
});

test("Copilot worker retries transcript read when events.jsonl flushes after agentStop", async () => {
  const { home, run, env, config } = fixture();
  const mock = join(home, "mock.mjs");
  const result = join(home, "sent.json");
  writeFileSync(mock, `import { writeFileSync } from "node:fs";
    globalThis.fetch = async (url, options) => {
      writeFileSync(${JSON.stringify(result)}, options.body);
      return Response.json({ok: true});
    };`);
  env.NODE_OPTIONS = "--import=" + pathToFileURL(mock).href;
  run("install", "copilot");
  writeFileSync(config, JSON.stringify({ botToken: "test", chatId: "99", events: ["finish"] }));
  const transcriptPath = join(home, "events.jsonl");
  writeFileSync(transcriptPath, JSON.stringify({ type: "assistant.turn_start" }) + "\n");
  const command = read(join(home, ".copilot/hooks/agent-notify.json")).hooks.agentStop[0].command;
  const res = spawnSync(command, {
    shell: true, env, encoding: "utf8", timeout: 3000,
    input: JSON.stringify({ stopReason: "end_turn", transcriptPath, cwd: home }),
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, "{}");
  await delay(40);
  writeFileSync(transcriptPath, [
    JSON.stringify({ type: "assistant.turn_start" }),
    JSON.stringify({ type: "assistant.message", data: { content: "Flushed late." } }),
  ].join("\n") + "\n");
  for (let i = 0; i < 100 && !existsSync(result); i++) await delay(20);
  assert.equal(read(result).text, `✅ Finished · Copilot · ${hostname()}\n\nFlushed late.\n\n${home}`);
});

test("long replies keep every word and end with the full folder on the last numbered page", async () => {
  const cwd = "/home/team/a project with spaces";
  const message = render(notification("Codex", "finish", { cwd, message: "one two 🙂 ".repeat(550) }));
  const sent = [];
  await send({ botToken: "abc", targets: [{ name: "chatId", id: "123" }] }, message, async (_, options) => {
    sent.push(JSON.parse(options.body).text);
    return Response.json({ ok: true });
  });
  assert.equal(sent.length, 2);
  assert.ok(sent.every((part) => part.length <= 4096));
  assert.ok(sent[0].endsWith(" "));
  assert.ok(!sent[0].includes(cwd));
  const label = "↪️ Continued 2/2\n\n";
  assert.ok(sent[1].startsWith(label));
  assert.ok(sent[1].endsWith(`\n\n${cwd}`));
  assert.equal(sent[0] + sent[1].slice(label.length), message.text);
});

test("plain Telegram messages respect Unicode boundaries and report API errors", async () => {
  const long = "a".repeat(4095) + "🙂" + "b".repeat(5000);
  const chunks = [...pages(long)];
  assert.equal(chunks.join(""), long);
  assert.ok(chunks.every((part) => part.length <= 4096 && !/[\uD800-\uDBFF]$/.test(part)));
  const config = { botToken: "abc", targets: [{ name: "chatId", id: "123" }] };
  await assert.rejects(send(config, "<answer>", async (url, options) => {
    assert.equal(url, "https://api.telegram.org/botabc/sendMessage");
    assert.equal(options.method, "POST");
    assert.deepEqual(JSON.parse(options.body), {
      text: "<answer>", chat_id: "123", link_preview_options: { is_disabled: true },
    });
    return Response.json({ ok: false, error_code: 401 });
  }), /delivery failed for chatId.*401/);
});
