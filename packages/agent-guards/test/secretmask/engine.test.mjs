// Run: node --test test/secretmask/engine.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { describe, test } from "node:test";
import {
  BUILTIN_SECRETS,
  buildPatternSet,
  findUnknownPlaceholders,
  getConfigCandidates,
  normalizeConfig,
  parseDurationMs,
  PlaceholderSession,
  redactDeep,
  redactText,
  restoreDeep,
  restoreText,
} from "../../core/secretmask/engine.mjs";

const session = () =>
  new PlaceholderSession({
    prefix: "__SECRET_",
    ttlMs: 3_600_000,
    maxMappings: 5000,
  });
const hits = (patterns, line) =>
  patterns.regex
    .filter((r) => new RegExp(r.pattern, r.flags).test(line))
    .map((r) => r.category);

describe("config", () => {
  test("defaults and parsing", () => {
    const c = normalizeConfig({});
    assert.equal(c.enabled, false);
    assert.equal(c.prefix, "__SECRET_");
    assert.equal(normalizeConfig({ placeholder_prefix: "X_" }).prefix, "__SECRET_");
    assert.equal(c.ttlMs, 3_600_000);
    assert.equal(c.maxMappings, 100000);
    assert.equal(c.blockUnknownPlaceholders, true);
    for (const [input, ms] of [
      ["500ms", 500],
      ["2s", 2000],
      ["3m", 180000],
      ["1d", 86400000],
      ["bad", 3_600_000],
    ]) {
      assert.equal(parseDurationMs(input), ms, input);
    }
  });

  test("config files: $SECRETMASK_CONFIG, then the project file, then the global file", () => {
    const saved = process.env.SECRETMASK_CONFIG;
    try {
      delete process.env.SECRETMASK_CONFIG;
      assert.deepEqual(getConfigCandidates("/proj", "/g/secretmask.config.json"), [
        path.join("/proj", "secretmask.config.json"),
        "/g/secretmask.config.json",
      ]);
      process.env.SECRETMASK_CONFIG = "custom.json";
      assert.deepEqual(getConfigCandidates("/proj", "/g/secretmask.config.json"), [
        path.join("/proj", "custom.json"),
        path.join("/proj", "secretmask.config.json"),
        "/g/secretmask.config.json",
      ]);
    } finally {
      if (saved === undefined) delete process.env.SECRETMASK_CONFIG;
      else process.env.SECRETMASK_CONFIG = saved;
    }
  });
});

describe("private documents", () => {
  const rules = buildPatternSet({});
  const hidden = "[SecretMask session data omitted]";
  const omitted = "[SecretMask config omitted]";
  function populated() {
    const writer = session();
    redactText("DB_PASSWORD=synthetic-bare-value", rules, writer);
    return writer.toJSON();
  }

  test("generic application responses and plain pairs are not mistaken for a session", () => {
    const reader = session();
    const { secret, entries } = populated();
    for (const rows of [[], [["ordinary", "value", 123]], [entries[0].slice(0, 2)]]) {
      const obj = { v: 1, secret, entries: rows, status: "ok" };
      assert.deepEqual(redactDeep(obj, rules, reader), obj);
      const text = redactText(JSON.stringify(obj), rules, reader).text;
      assert.equal(JSON.parse(text).status, "ok");
      assert.deepEqual(JSON.parse(text).entries, rows);
    }
  });

  test("individual legacy tuples and entries are omitted in text and structured results", () => {
    const reader = session();
    const row = populated().entries[0];
    for (const ph of [row[0], row[0].replace("__SECRET_", "__VG_")]) {
      const tuple = [ph, row[1], row[2]];
      assert.equal(redactDeep(tuple, rules, reader), hidden);
      assert.equal(redactText(JSON.stringify(tuple), rules, reader).text, hidden);
      for (const input of [[tuple], { entries: [tuple], status: "ok" }]) {
        const json = JSON.stringify(input);
        const output = redactText(json, rules, reader).text;
        assert.deepEqual(JSON.parse(output), redactDeep(input, rules, reader));
        assert.ok(!output.includes(row[1]));
        assert.equal(JSON.parse(redactText(JSON.stringify(json), rules, reader).text), output);
      }
      const cut = JSON.stringify([tuple, tuple]).slice(0, -9);
      assert.ok(!redactText(cut, rules, reader).text.includes(row[1]));
    }
    assert.equal(reader.forward.size, 0);
  });

  test("all session field orders are hidden without creating mappings", () => {
    const writer = session();
    redactText("DB_PASSWORD=synthetic-bare-value", rules, writer);
    const { v, secret, entries } = writer.toJSON();
    assert.equal(entries.length, 1);
    const reader = session();
    for (const obj of [
      { v, secret, entries }, { v, entries, secret }, { secret, v, entries },
      { secret, entries, v }, { entries, v, secret }, { entries, secret, v },
    ]) {
      assert.equal(redactDeep(obj, rules, reader), hidden);
      for (const space of [0, 2]) {
        const json = JSON.stringify(obj, null, space);
        assert.equal(redactText(json, rules, reader).text, hidden);
        assert.equal(redactText("output: " + json + "\n", rules, reader).text, "output: " + hidden + "\n");
      }
    }
    assert.equal(reader.forward.size, 0);
  });

  test("config rules are private even when disabled, excluded or from another session", () => {
    const reader = session();
    const keyword = { value: 'fixture } "quoted" {', category: "TEST" };
    for (const obj of [
      { patterns: { keywords: [keyword] }, enabled: false },
      { enabled: false, patterns: { _note: "migration", keywords: [keyword] } },
      { patterns: { builtin: [], regex: [{ pattern: "fixture" }] }, enabled: false },
      { enabled: true, patterns: { regex: [{ pattern: "fixture-[0-9]{2}" }] } },
      { enabled: false, patterns: { exclude: ["fixture-exclusion"] } },
      { patterns: { exclude: ["fixture-exclusion"] }, block_unknown_placeholders: true },
      { patterns: { exclude: [keyword.value], keywords: [keyword] }, enabled: true },
    ]) {
      const json = JSON.stringify(obj, null, 2);
      assert.deepEqual(redactDeep({ a: [obj, json], b: 3 }, rules, reader), { a: [omitted, omitted], b: 3 });
      const wrapper = { status: "ok", config: obj, count: 2 };
      assert.deepEqual(JSON.parse(redactText(JSON.stringify(wrapper), rules, reader).text),
        redactDeep(wrapper, rules, reader));
      assert.equal(redactText(json + "\n" + json, rules, reader).text, omitted + "\n" + omitted);
    }
    assert.equal(reader.forward.size, 0);
    const result = redactText("DB_PASSWORD=synthetic-bare-value\n" +
      JSON.stringify({ patterns: { keywords: [keyword] } }), rules, reader);
    assert.equal(result.text.includes("synthetic-bare-value"), false);
    assert.ok(result.text.endsWith(omitted));
    assert.equal(reader.forward.size, 1);
  });

  test("complete documents in logs survive stray braces, quotes and invalid wrappers", () => {
    const reader = session();
    const { secret, entries, v } = populated();
    for (const [obj, expected] of [
      [{ entries, secret, v }, hidden],
      [{ $schema: "local", enabled: false, patterns: { keywords: [{ value: "fixture" }] } }, omitted],
      [{ patterns: { keywords: [{ value: "fixture" }] } }, omitted],
    ]) {
      for (const prefix of ["starting {\n", 'odd "', 'start { "unfinished\n', "Result { data: "]) {
        const out = redactText(prefix + JSON.stringify(obj) + " } end", rules, reader).text;
        assert.ok(out.includes(expected), prefix);
        assert.ok(out.startsWith(prefix) && out.endsWith(" } end"));
        assert.ok(!out.includes(secret) && !out.includes("fixture"));
      }
    }
    assert.equal(reader.forward.size, 0);
  });

  test("numbered reads preserve surrounding lines and handle escaped field names", () => {
    const reader = session();
    const config = JSON.stringify({ enabled: true, patterns: { exclude: ["fixture"] } }, null, 2)
      .replace("patterns", "p\\u0061tterns");
    for (const separator of [": ", "\t", "→"]) {
      const numbered = config.split("\n").map((line, i) => "  " + (10 + i) + separator + line).join("\r\n");
      assert.equal(redactText("start\n" + numbered + "\nend", rules, reader).text,
        "start\n  10" + separator + omitted + "\nend");
    }
  });

  test("deep directory listings and ordinary nested patterns survive the parse budget", () => {
    const reader = session();
    for (const field of ['"entries":[', '"patterns":{}, "child":[']) {
      const tree = ('{"name":"dir",' + field).repeat(24) + JSON.stringify("a".repeat(16384)) + "]}".repeat(24);
      assert.equal(redactText(tree, rules, reader).text, tree);
    }
  });

  test("truncated escaped strings are scanned in bounded time", () => {
    const malformed = '{"stdout":"patterns ' + '\\"'.repeat(100000);
    const start = performance.now();
    assert.equal(redactText(malformed, rules, session()).text, malformed);
    assert.ok(performance.now() - start < 5000);
  });

  test("large encrypted records are omitted before credential matching", () => {
    const reader = session();
    const payload = "smk2d_" + "x".repeat(12_000_000);
    const record = { format: "agent-guards/secretmask-session", v: 2, payload };
    assert.equal(redactText(JSON.stringify(record), rules, reader).text, hidden);
    assert.equal(redactText(payload, rules, reader).text, hidden);
    assert.equal(reader.forward.size, 0);
  });

  test("unrelated glob and lint reports keep all their fields", () => {
    const reader = session();
    const lint = { enabled: true, patterns: { include: ["src/**"], exclude: ["dist/**"] } };
    for (const obj of [lint, { name: "demo", lint }, { patterns: { exclude: ["build/**"] } }]) {
      const text = JSON.stringify(obj, null, 2);
      assert.equal(redactText(text, rules, reader).text, text);
      assert.deepEqual(redactDeep(obj, rules, reader), obj);
    }
  });

  test("an encoded document is omitted without touching neighboring strings or notices", () => {
    const reader = session();
    const patterns = buildPatternSet({ keywords: [{ value: "config" }], regex: [{ pattern: "SecretMask" }] });
    const config = { enabled: true, patterns: { exclude: ["synthetic"] } };
    const obj = { stdout: JSON.stringify(config), stderr: "ok" };
    const out = redactText(JSON.stringify(obj), patterns, reader).text;
    assert.deepEqual(JSON.parse(out), { stdout: omitted, stderr: "ok" });
    assert.equal(redactText(out, patterns, reader).text, out);
    assert.equal(redactText(JSON.stringify(populated()), patterns, reader).text, hidden);
    assert.equal(reader.forward.size, 0);
  });

  test("punctuation after a quoted dump does not prevent decoding", () => {
    const reader = session();
    const { entries, secret, v } = populated();
    for (const [obj, notice] of [
      [{ enabled: true, patterns: { exclude: ["fixture"] } }, omitted],
      [{ entries, secret, v }, hidden],
    ]) {
      const encoded = JSON.stringify(JSON.stringify(obj));
      for (const suffix of [")", "; retrying", "."]) {
        const result = redactText("log(" + encoded + suffix, rules, reader);
        assert.equal(result.text, "log(" + JSON.stringify(notice) + suffix);
      }
      const first = JSON.stringify(JSON.stringify({ id: 1 }));
      for (const prefix of ["request(" + first + "); response(", '5" log(']) {
        assert.equal(redactText(prefix + encoded + ")", rules, reader).text,
          prefix + JSON.stringify(notice) + ")");
      }
    }
    assert.equal(reader.forward.size, 0);
  });

  test("large nested input does not recurse or reparse every containing object", () => {
    const reader = session();
    const depth = 10000;
    const dump = JSON.stringify(populated());
    const json = '{"payload":'.repeat(depth) + dump + "}".repeat(depth);
    const start = performance.now();
    const out = redactText(json, rules, reader).text;
    assert.ok(out.includes(hidden));
    assert.equal(out.length, json.length - dump.length + hidden.length + 2);
    const many = '{"v":1,"secret":"x","entries":[],"child":'.repeat(depth) + json + "}".repeat(depth);
    assert.ok(redactText(many, rules, reader).text.includes("omitted]"));
    assert.ok(performance.now() - start < 5000);
  });

  test("ordinary output stays readable and truncated session headers stay hidden", () => {
    const reader = session();
    const truncated = JSON.stringify(populated()).slice(0, -5);
    assert.equal(redactText(truncated, rules, reader).text, hidden);
    for (const text of [
      '{"patterns":{"keywords":["search"]}}',
      '{"entries":[],"v":1,"secret":"short"}',
      'not JSON {"patterns": bad}',
    ]) assert.equal(redactText(text, rules, reader).text, text);
  });
});

describe("pattern set", () => {
  test("every built-in pattern compiles, has a category and is unique", () => {
    assert.ok(BUILTIN_SECRETS.length >= 20);
    for (const rule of BUILTIN_SECRETS) {
      assert.match(rule.category, /^[A-Z0-9_]+$/);
      assert.doesNotThrow(() => new RegExp(rule.pattern, rule.flags));
    }
    const categories = new Set(BUILTIN_SECRETS.map((r) => r.category));
    assert.equal(categories.size, BUILTIN_SECRETS.length);
  });

  test("config rules are additive and gated by enabled; built-ins always on; no opt-in rules", () => {
    const rules = {
      regex: [{ pattern: "ZZZ-[0-9]{4}", category: "custom" }],
      // The old opt-in key adds no rules.
      builtin: ["email"],
      keywords: [{ value: "acme-internal", category: "name" }],
    };
    const n = BUILTIN_SECRETS.length;
    assert.equal(buildPatternSet({}, false).regex.length, n);
    assert.equal(buildPatternSet(rules, false).regex.length, n);
    assert.equal(buildPatternSet(rules, false).keywords.length, 0);
    const on = buildPatternSet(rules, true);
    assert.equal(on.regex.length, n + 1);
    assert.equal(on.keywords.length, 1);
  });

  test("a bad config regex is skipped and reported", () => {
    const set = buildPatternSet({ regex: [null, {}, { pattern: "private-text(", category: "x" }] });
    assert.equal(set.regex.length, BUILTIN_SECRETS.length);
    assert.deepEqual(set.errors, ["invalid patterns.regex[2]"]);
  });

  test("inline (?i) flag is peeled", () => {
    const set = buildPatternSet({
      regex: [{ pattern: "(?i)zzz-secret", category: "x" }],
    });
    const out = redactText("ZZZ-SECRET", set, session());
    assert.match(out.text, /^__SECRET_X_[0-9a-f]{12}__$/);
  });

  test("built-ins win an exact tie against a config rule", () => {
    const set = buildPatternSet({
      regex: [{ pattern: "\\bAKIA[0-9A-Z]{16}\\b", category: "shadow" }],
    });
    const out = redactText(
      ["AKIAIOSFOD", "NN7EXAMPLE"].join(""),
      set,
      session(),
    );
    assert.match(out.text, /^__SECRET_AWS_ACCESS_KEY_ID_/);
  });
});

describe("detection", () => {
  const patterns = buildPatternSet({}, false);

  const positives = [
    [
      "AWS_ACCESS_KEY_ID",
      ["aws_access_key_id = AKIAIOSFOD", "NN7EXAMPLE"].join(""),
    ],
    ["AWS_SESSION_KEY_ID", ["ASIAIOSFOD", "NN7EXAMPLE"].join("")],
    [
      "AWS_SECRET_ACCESS_KEY",
      [
        'aws_secret_access_key = "wJalrXUtnF',
        "EMI/K7MDEN",
        'G/bPxRfiCYEXAMPLEKEY"',
      ].join(""),
    ],
    [
      "GCP_PRIVATE_KEY",
      [
        '{"type":"service_account","private_key": "-----BEGIN PRIVAT',
        'E KEY-----\\nMIIEv"}',
      ].join(""),
    ],
    [
      "PRIVATE_KEY",
      [
        "-----BEGIN RSA ",
        "PRIVATE KEY-----\nMI",
        "IEow\n-----END RSA PRIVATE KEY-----",
      ].join(""),
    ],
    [
      "OPENAI_API_KEY",
      ["sk-proj-abcdefghijkl", "mnopqrstuvwxyz012345"].join(""),
    ],
    [
      "ANTHROPIC_API_KEY",
      ["sk-ant-api03-abcdef", "ghijklmnopqrstuvwxyz"].join(""),
    ],
    [
      "GOOGLE_API_KEY",
      ["AIzaSyA1234567890ab", "cdefghijklmnopqrstuv"].join(""),
    ],
    [
      "SLACK_TOKEN",
      ["xoxb", "123456789012-123456789012-abcdefghijklmnopqrstuvwx"].join("-"),
    ],
    [
      "SLACK_WEBHOOK_URL",
      [
        "https://hooks.slack.com",
        "services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX",
      ].join("/"),
    ],
    ["STRIPE_API_KEY", ["sk", "live_abcdefghijklmnopqrstuvwx"].join("_")],
    ["GITHUB_TOKEN", ["ghp_abcdefghijklmnop", "qrstuvwxyz0123456789"].join("")],
    [
      "GITHUB_TOKEN",
      ["github_pat_11ABCDEFG01234567", "89_abcdefghijklmnopqrstuvwxyz"].join(
        "",
      ),
    ],
    ["GITLAB_TOKEN", ["glpat-abcdefg", "hijklmnopqrst"].join("")],
    [
      "JWT",
      [
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwI",
        "n0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      ].join(""),
    ],
    [
      "VAULT_TOKEN",
      ["hvs.CAESIJabcdefghijklmno", "pqrstuvwxyz0123456789ABCD"].join(""),
    ],
    ["VAULT_SERVICE_TOKEN", ["s.abcdefghijk", "lmnopqrstuvwx"].join("")],
    ["DOPPLER_TOKEN", ["dp.pt", ".abcde", "fghijklmnop"].join("")],
    ["ONEPASSWORD_REF", ["op:", "//v", "ault/it", "em/credential"].join("")],
    [
      "SENDGRID_API_KEY",
      [
        "SG",
        "abcdefghijklmnopqrstuv.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ",
      ].join("."),
    ],
    ["NPM_TOKEN", ["npm_abcdefghijklmnop", "qrstuvwxyz0123456789"].join("")],
    [
      "ATLASSIAN_API_TOKEN",
      ["ATATT3xFfGF0abcdefghij", "klmnopqrstuvwxyz0123=ABCD1234"].join(""),
    ],
    [
      "TELEGRAM_BOT_TOKEN",
      ["123456789:AA", "Fabcdefghijklmnopqrstuvwxyz012345"].join(""),
    ],
    [
      "SENTRY_DSN",
      [
        "https://0123456789abcdef",
        "0123456789abcdef@o123456.ingest.sentry.io/4504",
      ].join(""),
    ],
    ["AUTH_HEADER", ["Authorization: Basic dXNlcjpw", "YXNzd29yZA=="].join("")],
    ["AUTH_HEADER", ["-H 'Authorization: Bearer abcdef", "123456'"].join("")],
    [
      "URL_PASSWORD",
      ["postgres://appuser:S3cr3tP", "4ssw0rd@postgres:5432/appdb"].join(""),
    ],
    ["URL_PASSWORD", ["redis://:onlypa", "ssword@redis:6379"].join("")],
    [
      "SENSITIVE_VALUE",
      ["POSTGRES_PASSWORD=hunte", "r2hun", "ter2hunter2"].join(""),
    ],
    [
      "SENSITIVE_VALUE",
      ['{"api_key": "abcdefghij0', '123456789xyz"}'].join(""),
    ],
    ["PASSWORD_VALUE", ["DB_PASSWORD=shor", "tpw1"].join("")],
  ];
  for (const [category, sample] of positives) {
    test(`${category} is detected: ${sample.slice(0, 40)}`, () => {
      assert.ok(hits(patterns, sample).includes(category));
    });
  }

  const negatives = [
    "NODE_ENV=production",
    "PORT=8080",
    "image: postgres:16-alpine",
    "const password = process.env.DB_PASSWORD;",
    "password: ${DB_PASSWORD}",
    "api_key: process.env.API_KEY",
    "localhost:5432",
    "version: 3.9",
    "monkey: business_as_usual_value",
    "curl -s http://localhost:8080/health",
    "timezone: Asia/Ho_Chi_Minh",
    "restart: unless-stopped",
    "Authorization: Bearer $TOKEN",
    "Authorization: Bearer ${API_TOKEN}",
    "https://sentry.io/organizations/acme/issues/123/",
  ];
  test("no false positives", () => {
    for (const line of negatives)
      assert.deepEqual(hits(patterns, line), [], line);
  });

  test("the key name stays, so the shape stays readable", () => {
    const out = redactText(
      ["POSTGRES_PASSWORD=S3cr", "3tP4", "ssw0rd123"].join(""),
      patterns,
      session(),
    );
    assert.match(
      out.text,
      /^POSTGRES_PASSWORD=__SECRET_[A-Z0-9_]+?_[0-9a-f]{12}__$/,
    );
    const urls = [
      [
        "DATABASE_URL=postgres://appuser:S3cr3tP",
        "4ssw0rd@postgres:5432/appdb",
      ].join(""),
      [
        "DATABASE_URL=postgres://appuser:P@ss",
        "w0rd123@postgres:5432/appdb",
      ].join(""),
      [
        "DATABASE_URL=postgres://appuser:S3cr3tP",
        "4ssw0rd@postgres:5432/appdb?u=a@b",
      ].join(""),
    ];
    for (const sample of urls) {
      assert.match(
        redactText(sample, patterns, session()).text,
        /^DATABASE_URL=postgres:\/\/appuser:__SECRET_URL_PASSWORD_[0-9a-f]{12}__@postgres:5432\/appdb(\?u=a@b)?$/,
        sample,
      );
    }
  });

  test("value length thresholds differ per key", () => {
    assert.equal(
      redactText("token=abc12345", patterns, session()).text,
      "token=abc12345",
    );
    assert.doesNotMatch(
      redactText(["DB_PASSWORD=abc1", "2345"].join(""), patterns, session())
        .text,
      /abc12345/,
    );
  });

  test("exclude keeps a value", () => {
    const set = buildPatternSet(
      { exclude: [["ASIAIOSFOD", "NN7EXAMPLE"].join("")] },
      false,
    );
    assert.equal(
      redactText(["ASIAIOSFOD", "NN7EXAMPLE"].join(""), set, session()).text,
      ["ASIAIOSFOD", "NN7EXAMPLE"].join(""),
    );
  });
});

describe("generic credential fields", () => {
  const rules = buildPatternSet({});
  const attribute = "telemetry.sdk.version";

  test("lowercase dotted names in key stay readable without creating mappings", () => {
    const reader = session();
    for (const key of [attribute, "db.connection_string", "db.connection.string",
      "http.response_content_length_uncompressed", "http.response_content_lenght_uncompressedd"]) {
      for (const tag of [{ key }, { key, value: "demo" }, { value: "demo", key }]) {
        const json = JSON.stringify(tag, null, 2);
        const data = { tag, json, stdout: JSON.stringify([tag]) };
        assert.deepEqual(redactDeep(data, rules, reader), data);
      }
    }
    assert.equal(reader.forward.size, 0);
  });

  test("bare key and token labels and dotted paths do not trigger generic masking", () => {
    const reader = session();
    const value = "ordinary-application-identifier";
    for (const name of ["key", "KEY", "token", "Token", "event.key", "event.key.name", "event.token"]) {
      for (const text of [name, name + "=" + value, name + ": " + value,
        JSON.stringify({ [name]: value }), JSON.stringify({ [name]: attribute })]) {
        assert.equal(redactText(text, rules, reader).text, text);
      }
    }
    assert.equal(reader.forward.size, 0);
  });

  test("compound and credential-specific names still mask generic values", () => {
    for (const name of ["access", "refresh", "SIGNING_KEY", "ENCRYPTION_KEY", "SECRET_KEY",
      "api_key", "AWS_SECRET_ACCESS_KEY", "access_token", "my-token", "app.api_key", "apiKey",
      "refreshToken", "event.secret", "event.key.password"]) {
      for (const text of [name + "=" + attribute, JSON.stringify({ [name]: attribute })]) {
        assert.equal(redactText(text, rules, session()).matches[0]?.category, "SENSITIVE_VALUE", name);
      }
    }
  });

  test("token formats, custom keywords and custom regexes still take precedence", () => {
    for (const [key, category] of [["hvs." + "a".repeat(24), "VAULT_TOKEN"],
      ["dp.pt." + "a".repeat(24), "DOPPLER_TOKEN"]]) {
      for (const name of ["key", "token", "event.key"]) {
        assert.equal(redactText(JSON.stringify({ [name]: key }), rules, session()).matches[0]?.category, category);
      }
    }
    for (const config of [
      { keywords: [{ value: attribute, category: "CUSTOM" }] },
      { regex: [{ pattern: "telemetry\\.sdk\\.version", category: "SENSITIVE_VALUE" }] },
    ]) {
      const reader = session();
      const json = JSON.stringify({ key: attribute });
      const out = redactText(json, buildPatternSet(config), reader);
      assert.ok(!out.text.includes(attribute));
      assert.equal(restoreText(out.text, reader), json);
    }
  });
});

describe("session", () => {
  test("a secret repeated in one text gets one placeholder at each place", () => {
    const s = session();
    const secret = ["S3cr3tP", "4ssw0rd"].join("");
    const text = `DATABASE_URL=postgres://app:${secret}@db:5432/app\n`.repeat(
      50,
    );
    const out = redactText(text, buildPatternSet({}, false), s);
    assert.equal(out.matches.length, 50);
    assert.equal(new Set(out.matches.map((m) => m.placeholder)).size, 50);
    assert.ok(!out.text.includes(secret));
    assert.equal(restoreText(out.text, s), text);
  });

  test("a place keeps its placeholder: same source again, after a reload, not in other sources", () => {
    const patterns = buildPatternSet({}, false);
    const line = ["POSTGRES_PASSWORD=abcde", "fghij", "0123456789"].join("");
    const s = session();
    const redact = (source) =>
      redactDeep({ a: line, b: [line] }, patterns, s, source);
    const first = redact("Read:/app/.env");
    assert.notEqual(first.a, first.b[0]);
    const size = s.forward.size;
    s.dirty = false;
    assert.deepEqual(redact("Read:/app/.env"), first);
    assert.equal(s.forward.size, size);
    assert.equal(s.dirty, false);
    const other = redact("Read:/app/.env.local");
    assert.notEqual(other.a, first.a);
    assert.notEqual(other.b[0], first.b[0]);

    const reloaded = PlaceholderSession.fromJSON(s.toJSON(), {
      prefix: "__SECRET_",
      ttlMs: 3_600_000,
      maxMappings: 5000,
    });
    assert.equal(reloaded.dirty, false);
    assert.deepEqual(
      redactDeep({ a: line, b: [line] }, patterns, reloaded, "Read:/app/.env"),
      first,
    );
    assert.equal(reloaded.dirty, false);
    assert.deepEqual(restoreDeep(first, reloaded), { a: line, b: [line] });
  });

  test("TTL and max mappings remove old entries", () => {
    const s = new PlaceholderSession({
      prefix: "__SECRET_",
      ttlMs: 1000,
      maxMappings: 2,
    });
    const a = s.getOrCreatePlaceholder("value-a", "T");
    s.created.set(a, Date.now() - 5000);
    s.cleanup();
    assert.equal(s.lookup(a), undefined);

    const b = s.getOrCreatePlaceholder("value-b", "T");
    s.getOrCreatePlaceholder("value-c", "T");
    s.created.set(b, Date.now() - 10);
    s.getOrCreatePlaceholder("value-d", "T");
    assert.equal(s.lookup(b), undefined);
    assert.equal(s.forward.size, 2);
  });
});

describe("round trip", () => {
  const patterns = buildPatternSet({}, false);
  const sample = [
    ["POSTGRES_PASSWORD=S3cr", "3tP4", "ssw0rd123"].join(""),
    [
      "DATABASE_URL=postgres://appuser:S3cr3tP",
      "4ssw0rd@postgres:5432/appdb",
    ].join(""),
    ["REDIS_URL=redis://:hunter2", "hunter2@redis:6379/0"].join(""),
    ["API_KEY=abcdefghij0", "123456789xyz"].join(""),
    [
      "aws_secret_access_key = wJalrXUtnF",
      "EMI/K7MDEN",
      "G/bPxRfiCYEXAMPLEKEY",
    ].join(""),
    "NODE_ENV=production",
    "const tz = process.env.DB_PASSWORD;",
  ].join("\n");

  test("redact then restore is byte identical", () => {
    const s = session();
    const out = redactText(sample, patterns, s);
    assert.doesNotMatch(out.text, /S3cr3tP4ssw0rd/);
    assert.equal(restoreText(out.text, s), sample);
  });

  test("deep helpers do not change the input", () => {
    const s = session();
    const input = { a: [sample], b: { c: 1, d: sample } };
    const copy = structuredClone(input);
    const redacted = redactDeep(input, patterns, s);
    assert.deepEqual(input, copy);
    assert.doesNotMatch(JSON.stringify(redacted), /S3cr3tP4ssw0rd/);
    assert.equal(redacted.b.c, 1);
    assert.deepEqual(restoreDeep(redacted, s), input);
  });

  test("two adjacent placeholders both restore", () => {
    const s = session();
    const a = s.getOrCreatePlaceholder("POSTGRES_PASSWORD", "PASSWORD_VALUE");
    const b = s.getOrCreatePlaceholder("hunter2hunter2", "PASSWORD_VALUE");
    assert.equal(restoreText(a + b, s), "POSTGRES_PASSWORDhunter2hunter2");
  });

  test("the redactor leaves its own output alone", () => {
    const s = session();
    const once = redactText(sample, patterns, s);
    const twice = redactText(once.text, patterns, s);
    assert.equal(twice.matches.length, 0);
    assert.equal(twice.text, once.text);

    // Text after a placeholder is not masked as a new value.
    const value = ["Dummy", "Value12345"].join("");
    const ph = redactText(`db_password=${value}`, patterns, s).text.slice(12);
    for (const tail of ["\\n'", ";host=db", "&user=bob"]) {
      const input = `{ v: 'db_password=${ph}${tail}' }`;
      const out = redactText(input, patterns, s);
      assert.equal(out.matches.length, 0, tail);
      assert.equal(out.text, input);
    }
    // Text before a placeholder is still masked. Two new copies of the value get
    // two different placeholders.
    const mixed = redactText(
      `password=abcdefgh12${ph};x password=${value} pwd=${value}`,
      patterns,
      s,
    );
    assert.deepEqual(
      mixed.matches.map((m) => m.original),
      ["abcdefgh12", value, value],
    );
    assert.notEqual(mixed.matches[1].placeholder, mixed.matches[2].placeholder);
    assert.equal(
      restoreText(mixed.text, s),
      `password=abcdefgh12${value};x password=${value} pwd=${value}`,
    );
  });

  test("partly overlapping matches split into parts that restore", () => {
    const s = session();
    const overlap = buildPatternSet(
      {
        keywords: [{ value: "beta-gamma", category: "K" }],
        regex: [{ pattern: "alpha-beta", category: "R" }],
      },
      true,
    );
    const input = "x alpha-beta-gamma y";
    const out = redactText(input, overlap, s);
    assert.deepEqual(out.matches.map((m) => m.original).sort(), [
      "alpha-",
      "beta-gamma",
    ]);
    assert.doesNotMatch(out.text, /alpha|beta|gamma/);
    assert.equal(restoreText(out.text, s), input);
  });

  test("a restore that uncovers another placeholder resolves it", () => {
    const s = session();
    const inner = s.getOrCreatePlaceholder("inner-secret", "TEST");
    const outer = s.getOrCreatePlaceholder(`prefix ${inner} suffix`, "TEST");
    assert.equal(restoreText(outer, s), "prefix inner-secret suffix");
  });

  test("unknown placeholders stay and are reported", () => {
    const s = session();
    const known = s.getOrCreatePlaceholder("x-secret", "T");
    const unknown = ["__SECRET", "TEST_0123456789ab__"].join("_");
    assert.equal(restoreText(unknown, s), unknown);
    assert.deepEqual(findUnknownPlaceholders(`${known} ${unknown}`, s), [
      unknown,
    ]);
  });

  test("an old __VG_ placeholder is unknown and is not restored", () => {
    const s = session();
    const legacy = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");
    // A session with the old prefix knows the value, but the new session does not.
    s.set(legacy, "old-secret", Date.now());
    assert.equal(restoreText(`echo ${legacy}`, s), `echo ${legacy}`);
    assert.deepEqual(findUnknownPlaceholders(`echo ${legacy}`, s), [legacy]);
  });
});
