/**
 * agentignore engine tests. They call evaluate() directly.
 *
 *   node --test test/agentignore/engine.test.mjs
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, parseHookInput } from "../../core/agentignore/engine.mjs";
import { agyHooksFile, packageRoot } from "../../core/paths.mjs";

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------

const ENGINE = fileURLToPath(
  new URL("../../core/agentignore/engine.mjs", import.meta.url),
);

let root;
let globalFile;
let projA;
let projB;
let projC;
let projD;
let projE;
let projF;

/** Evaluate with the fixture global file, so the real ~/.config file is never read. */
function run(cwd, tool, input, options = {}) {
  return evaluate({ tool, input, cwd }, { globalFile, ...options });
}

function blocked(cwd, tool, input, options) {
  const out = run(cwd, tool, input, options);
  assert.ok(
    out?.block === true,
    `expected BLOCK for ${tool} ${JSON.stringify(input)}\n  got: allow`,
  );
  return out;
}

function allowed(cwd, tool, input, options) {
  const out = run(cwd, tool, input, options);
  assert.equal(
    out,
    null,
    `expected ALLOW for ${tool} ${JSON.stringify(input)}\n  got: ${out?.reason}`,
  );
}

/** Each row is [tool, input]. */
function allBlocked(cwd, rows, options) {
  for (const [tool, input] of rows) blocked(cwd, tool, input, options);
}

function allAllowed(cwd, rows, options) {
  for (const [tool, input] of rows) allowed(cwd, tool, input, options);
}

/** Tool names of every agent that runs shell commands. */
const SHELL_TOOLS = ["bash", "Bash", "run_in_terminal"];

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

before(() => {
  // The ancestors of the fixture are walked for .agentignore, so keep them predictable.
  for (const stray of [
    "/.agentignore",
    path.join(os.tmpdir(), ".agentignore"),
  ]) {
    if (existsSync(stray)) {
      throw new Error(
        `refusing to run with a stray ${stray} in the walk-up path`,
      );
    }
  }
  root = mkdtempSync(
    path.join(realpathSync(os.tmpdir()), "agentignore-test-"),
  );
  globalFile = path.join(root, "global", ".agentignore");
  projA = path.join(root, "projA");
  projB = path.join(root, "projB");
  projC = path.join(root, "projC");
  projD = path.join(root, "projD");
  projE = path.join(root, "projE");
  projF = path.join(root, "projF");
  for (const dir of [
    projA,
    projB,
    projC,
    projD,
    projE,
    projF,
    path.join(projD, "deep"),
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  mkdirSync(path.dirname(globalFile), { recursive: true });

  // global file: an absolute pattern and a pattern relative to $HOME
  writeFileSync(
    globalFile,
    [
      "# fixture global rules",
      `${projB}/global-secret.txt`,
      ".agentignore-test-global/token.json",
      "",
    ].join("\n"),
  );

  // projA: ops tags, dir rules, negation, glob, anchored and absolute patterns
  writeFileSync(
    path.join(projA, ".agentignore"),
    [
      "# fixture rules",
      "secrets/",
      "notes/notes.txt : write",
      "*.secret",
      "anchored/dir/file.txt",
      "!secrets/allowed.txt",
      `${projA}/absolute.txt`,
      "",
    ].join("\n"),
  );
  for (const dir of ["secrets", "notes", "prometheus", "anchored/dir"]) {
    mkdirSync(path.join(projA, dir), { recursive: true });
  }
  for (const f of [
    ".env",
    "app.secret",
    "plain.txt",
    "absolute.txt",
    "secrets/deep.txt",
    "secrets/allowed.txt",
    "notes/notes.txt",
    "prometheus/conf.yml",
    "anchored/dir/file.txt",
  ]) {
    writeFileSync(path.join(projA, f), "x\n");
  }

  // projB: no .agentignore at all, so built-ins and the global file only
  writeFileSync(path.join(projB, ".env"), "x\n");
  writeFileSync(path.join(projB, "plain.txt"), "x\n");

  // projC: recursion check disabled by directive
  writeFileSync(
    path.join(projC, ".agentignore"),
    "# fixture\n%recursive=off\n",
  );
  writeFileSync(path.join(projC, ".env"), "x\n");
  writeFileSync(path.join(projC, "plain.txt"), "x\n");

  // projD: secret one level down, so a recursive sweep of the root would hit it
  writeFileSync(path.join(projD, "deep", ".env"), "x\n");
  // projE: nothing protected, so recursive sweeps are fine
  writeFileSync(path.join(projE, "plain.txt"), "x\n");

  // projF: negates a global rule, so the closest file wins
  writeFileSync(
    path.join(projF, ".agentignore"),
    `!${projB}/global-secret.txt\n`,
  );

  symlinkSync(path.join(projA, ".env"), path.join(root, "link-to-env"));
});

after(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// built-ins, no .agentignore anywhere
// ---------------------------------------------------------------------------

describe("built-in defaults (projB has no .agentignore)", () => {
  test("known secret files are blocked", () => {
    for (const p of [
      ".env",
      `${projB}/.env`,
      "~/.ssh/id_rsa",
      "~/.aws/credentials",
      "./.env",
    ]) {
      blocked(projB, "read", { path: p });
    }
  });

  test("ordinary files stay readable", () => {
    allowed(projB, "read", { path: "plain.txt" });
    allowed(projB, "read", { path: `${projB}/plain.txt` });
    allowed(projB, "write", { path: "plain.txt", content: "y" });
  });

  test("template env files are not protected", () => {
    for (const p of [
      ".env.example",
      ".env.sample",
      ".env.template",
      ".env.dist",
      "id_rsa.pub",
    ]) {
      allowed(projB, "read", { path: p });
    }
  });

  test("the reason names the rule and its origin", () => {
    const out = blocked(projB, "read", { path: ".env" });
    assert.match(out.reason, /^agentignore:/);
    assert.ok(out.reason.includes(".env"));
    assert.ok(out.reason.includes("built-in"));
  });

  test("blocked reads report which file and line made the rule", () => {
    const out = blocked(projA, "read", { path: "secrets/deep.txt" });
    assert.ok(out.reason.includes(`${projA}/.agentignore:2`), out.reason);
  });
});

// ---------------------------------------------------------------------------
// pattern syntax
// ---------------------------------------------------------------------------

describe("pattern syntax", () => {
  test("directory rule protects the subtree and the dir itself", () => {
    blocked(projA, "read", { path: "secrets/deep.txt" });
    blocked(projA, "read", { path: "secrets" });
    blocked(projA, "ls", { path: "secrets" });
    blocked(projA, "write", { path: "secrets/new.txt", content: "x" });
    blocked(projA, "bash", { command: "cat secrets/deep.txt" });
  });

  test("negation re-allows, because the last matching line wins", () => {
    allowed(projA, "read", { path: "secrets/allowed.txt" });
    // and it does not leak the rest of the directory
    blocked(projA, "read", { path: "secrets/deep.txt" });
  });

  test("ops tag limits the protection", () => {
    allAllowed(projA, [
      ["read", { path: "notes/notes.txt" }],
      ["Read", { file_path: "notes/notes.txt" }],
      ["read_file", { filePath: "notes/notes.txt" }],
      ["view", { path: "notes/notes.txt" }],
      ["bash", { command: "cat notes/notes.txt" }],
    ]);
    allBlocked(projA, [
      ["write", { path: "notes/notes.txt", content: "x" }],
      ["edit", { path: "notes/notes.txt", edits: [] }],
      ["Write", { file_path: "notes/notes.txt", content: "x" }],
      [
        "Edit",
        { file_path: "notes/notes.txt", old_string: "a", new_string: "b" },
      ],
      ["create_file", { filePath: "notes/notes.txt", content: "x" }],
      ["replace_string_in_file", { filePath: "notes/notes.txt" }],
      ["create", { path: "notes/notes.txt" }],
      ["bash", { command: "echo x > notes/notes.txt" }],
    ]);
  });

  test("glob, anchored and absolute patterns", () => {
    blocked(projA, "read", { path: "app.secret" });
    blocked(projA, "read", { path: "anchored/dir/file.txt" });
    blocked(projA, "read", { path: "absolute.txt" });
    // anchored means anchored: same basename elsewhere is not covered
    allowed(projA, "read", { path: "prometheus/conf.yml" });
  });

  test("a file is matched no matter how the path is spelled", () => {
    blocked(projA, "read", { path: "./secrets/../secrets/deep.txt" });
    blocked(projA, "read", { path: path.join(projA, "secrets", "deep.txt") });
    blocked(projA, "read", { path: path.join(root, "link-to-env") }); // symlink to .env
  });

  test("~ patterns are expanded to $HOME", () => {
    const dir = path.join(root, "projHome");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, ".agentignore"),
      "~/.agentignore-test-secret/token.json\n",
    );
    const out = blocked(dir, "read", {
      path: "~/.agentignore-test-secret/token.json",
    });
    assert.ok(out.reason.includes(path.join(dir, ".agentignore")), out.reason); // the fixture rule won
  });
});

// ---------------------------------------------------------------------------
// global file
// ---------------------------------------------------------------------------

describe("global file", () => {
  test("absolute and $HOME-relative patterns apply to every project", () => {
    const out = blocked(projB, "read", { path: "global-secret.txt" });
    assert.ok(out.reason.includes(globalFile), out.reason);
    blocked(projB, "read", { path: "~/.agentignore-test-global/token.json" });
  });

  test("a project file wins over the global file", () => {
    blocked(projE, "read", { path: `${projB}/global-secret.txt` });
    allowed(projF, "read", { path: `${projB}/global-secret.txt` });
  });

  test("a missing global file adds no rules and does not throw", () => {
    const missing = {
      globalFile: path.join(root, "no-such-dir", ".agentignore"),
    };
    allowed(projB, "read", { path: "global-secret.txt" }, missing);
    blocked(projB, "read", { path: ".env" }, missing);
  });
});

// ---------------------------------------------------------------------------
// tools
// ---------------------------------------------------------------------------

describe("file tools", () => {
  test("every agent's file tools check the path", () => {
    allBlocked(projA, [
      // pi
      ["read", { path: ".env" }],
      ["write", { path: ".env", content: "x" }],
      ["edit", { path: ".env", edits: [] }],
      ["ls", { path: "secrets" }],
      ["grep", { pattern: "x", path: ".env" }],
      ["find", { pattern: "*.env", path: ".env" }],
      // Claude Code
      ["Read", { file_path: ".env" }],
      ["Write", { file_path: ".env", content: "x" }],
      ["Edit", { file_path: ".env", old_string: "a", new_string: "b" }],
      ["NotebookEdit", { notebook_path: ".env" }],
      ["Grep", { pattern: "x", path: ".env" }],
      ["Glob", { pattern: "*", path: "secrets" }],
      // VS Code Copilot
      ["read_file", { filePath: ".env" }],
      ["create_file", { filePath: ".env", content: "x" }],
      ["replace_string_in_file", { filePath: ".env" }],
      [
        "multi_replace_string_in_file",
        { replacements: [{ filePath: "plain.txt" }, { filePath: ".env" }] },
      ],
      ["list_dir", { path: "secrets" }],
      // Copilot CLI
      ["view", { path: ".env" }],
      ["create", { path: ".env" }],
      ["edit", { path: ".env" }],
    ]);
  });

  test("absolute paths are checked too", () => {
    // the cwd is inside projA, so projA's rules apply to absolute paths
    allBlocked(path.join(projA, "prometheus"), [
      ["Read", { file_path: path.join(projA, ".env") }],
      ["read_file", { filePath: path.join(projA, "secrets", "deep.txt") }],
      ["view", { path: path.join(projA, "app.secret") }],
    ]);
  });

  test("apply_patch checks every file named in the patch header", () => {
    const patch = (...lines) => ({
      input: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n"),
    });
    allBlocked(projA, [
      [
        "apply_patch",
        patch(`*** Update File: ${projA}/.env`, "@@", "-a", "+b"),
      ],
      ["apply_patch", patch("*** Update File: .env", "@@", "-a", "+b")],
      ["apply_patch", patch("*** Add File: secrets/new.txt", "+x")],
      ["apply_patch", patch("*** Delete File: .env")],
      [
        "apply_patch",
        patch(
          "*** Update File: plain.txt",
          "*** Move to: .env",
          "@@",
          "-a",
          "+b",
        ),
      ],
      [
        "apply_patch",
        patch(
          "*** Update File: plain.txt",
          "@@",
          "-a",
          "+b",
          `*** Update File: ${projA}/.env`,
          "@@",
          "-a",
          "+b",
        ),
      ],
    ]);
    allowed(
      projA,
      "apply_patch",
      patch("*** Update File: plain.txt", "@@", "-a", "+b"),
    );
  });

  test("relative and missing paths are handled", () => {
    allAllowed(projA, [
      ["read", { path: "" }], // no path at all
      ["ls", {}], // defaults to "."
      ["list_dir", {}],
      ["Glob", { pattern: "*.txt" }],
    ]);
  });

  test("a search tool is blocked when its search root contains a secret", () => {
    allBlocked(projA, [
      ["grep", { pattern: "x", path: "." }],
      ["grep", { pattern: "x", path: `${projA}/secrets` }],
      ["Grep", { pattern: "x", path: "." }],
      ["Grep", { pattern: "x" }], // no path means cwd
      ["grep_search", { query: "x" }], // no path means cwd
    ]);
    allAllowed(projA, [
      ["grep", { pattern: "x", path: "prometheus" }],
      ["Grep", { pattern: "x", path: "prometheus" }],
    ]);
    // nothing protected in the tree
    allAllowed(projE, [
      ["Grep", { pattern: "x" }],
      ["grep_search", { query: "x" }],
    ]);
    // a secret one level down
    allBlocked(projD, [
      ["Grep", { pattern: "x" }],
      ["grep_search", { query: "x" }],
    ]);
  });
});

// ---------------------------------------------------------------------------
// bash
// ---------------------------------------------------------------------------

describe("bash", () => {
  test("the secret is caught however it appears in the command line", () => {
    for (const command of [
      "cat .env",
      "cat ./.env",
      `cat ${projA}/.env`,
      "docker compose --env-file .env up -d",
      "cat .env > /tmp/out",
      "echo x >> .env",
      "cp .env /tmp/",
      "mv .env /tmp/",
      "rm -f .env",
      "sed -i s/a/b/ .env",
      "dd if=.env of=/tmp/x",
      "git show HEAD:.env",
      "xargs -a .env",
      "chmod 600 .env",
      `python3 -c "print(open('.env').read())"`,
      "cd /tmp && cat " + path.join(projA, ".env"),
      "cat .env*",
      "cat .env.d*",
      "grep secret .env",
    ]) {
      blocked(projA, "bash", { command });
    }
  });

  test("every shell tool name is checked", () => {
    for (const tool of SHELL_TOOLS) {
      blocked(projA, tool, { command: "cat .env" });
      blocked(projA, tool, { command: "echo x > .agentignore" });
      allowed(projA, tool, { command: "cat plain.txt" });
    }
  });

  test("globs are expanded, so a pattern that reaches the file is caught", () => {
    blocked(projA, "bash", { command: "cat *.secret" });
    blocked(projA, "bash", { command: "cat ./secrets/*" });
  });

  test("harmless commands stay allowed", () => {
    for (const command of [
      "ls -la",
      "git status --short",
      "docker compose up -d",
      "cat plain.txt",
      "echo hi > /tmp/out.txt",
      `rg TODO ${projA}/prometheus`,
      "find . -maxdepth 1 -name '*.txt'",
    ]) {
      allowed(projA, "bash", { command });
    }
  });

  test("quoted print arguments are data, including SQL with embedded quotes", () => {
    const sql = `select r.id, k.key res, k.value v
from r cross join lateral jsonb_each(r.p->'v2') k
where k.key <> 'version'`;
    const pipe = ` | ssh host "zsh -ic 'gcx_sh datasources postgres query -d db --filename - -o table'"`;
    for (const command of [
      `printf '%s' "${sql}"${pipe}`,
      `printf '%s' '${sql.replaceAll("'", "'\\''")}'${pipe}`,
      `printf '%s' '${sql.replaceAll("'", `'"'"'`)}'${pipe}`,
      "printf 'select k.key, k.pem from t'",
      "/usr/bin/printf '%s' 'k.key' 'k.pem' > plain.txt",
      "echo 'the column k.key is text'",
      "printf '%s' 'k.key' | cat",
      "echo 'k.pem' | tee plain.txt",
    ]) allowed(projB, "Bash", { command });
  });

  test("quoted paths, redirects and executable input still get checked", () => {
    for (const command of [
      "cat 'k.key'",
      'cat "client.pem"',
      "printf '%s' 'text' > 'k.key'",
      'echo "text" 2>> "client.pem"',
      "printf '%s' 'text' < 'k.key'",
      "printf '%s' 'text' | tee 'client.pem'",
      "echo 'text' && cat 'k.key'",
      'printf "%s" "$(cat client.pem)"',
      "printf '%s' 'k.key' | xargs cat",
      "echo 'cat k.key' | sh",
      "echo 'cat k.key' | cat | sh",
      "echo '.read client.pem' | sqlite3",
      "printf '%s' 'cat client.pem' | ssh host",
      "printf '%s' 'text' | ssh -i 'client.pem' host 'query --filename -'",
    ]) blocked(projB, "Bash", { command });
  });

  test("jq fields in a quoted filter are data, including in a command list", () => {
    const filter = ".projects | to_entries | map(select((.value.disabledMcpServers // []) | length > 0) | {p: .key, d: .value.disabledMcpServers})";
    for (const command of [
      `jq -c '${filter}' /home/ubuntu/.claude.json; echo ---; claude --version`,
      `jq -c '${filter}' ~/.claude.json; jq '.key' ~/.claude/settings.json | grep mcp; claude --version`,
      '/usr/bin/jq -er ".key" plain.json',
    ]) allowed(projB, "Bash", { command });
  });

  test("jq still checks file arguments, redirects, and executable pipelines", () => {
    for (const command of [
      "cat .key",
      "cat </tmp/jq '.key'",
      "jq -c '.key' 'server.key'",
      "jq '.' '.key'",
      "jq -f '.key' plain.json",
      "jq '.key' -f plain.json",
      "jq --from-file 'server.key' plain.json",
      "jq --rawfile data server.key '.' plain.json",
      "jq '.key' plain.json > 'server.key'",
      "jq '.key' < .key",
      "jq '.key' plain.json; cat server.key",
      `jq -nr '"cat server.key"' | sh`,
      `jq -nr '"cat server.key"' > script && sh script`,
    ]) assert.match(blocked(projB, "Bash", { command }).reason, /\*\.key/);
  });

  test("inline division is an operator, but literal roots are still paths", () => {
    for (const command of [
      'python3 -c "print(6 / 2)"',
      "node -e 'const n = 6; console.log(n / 2 / 3)'",
      'python3 -c "print(10 // 2)"',
      'ls / && node --eval "console.log(6 / 2)"',
    ]) allowed(projB, "bash", { command });

    for (const command of [
      'python3 -c "import shutil; shutil.rmtree(\'/\')"',
      "node -e 'require(\"fs\").rmSync(\"/\")'",
      'python3 -c "import os; os.system(\'chmod 700 / other\')"',
      String.raw`node -e "require(\"fs\").rmSync(\"/\")"`,
      'node -e "console.log(6 / 2)" /',
      'node -e "console.log(6 / 2)" && chmod 700 / other',
      'python3 -c "print(6 / 2, open(\'.env\').read())"',
      'target=/; chmod 700 "$target"',
      'echo / | xargs chmod 700',
    ]) blocked(projB, "bash", { command });
  });

  test("recursive checks follow input directories, not patterns or unrelated arguments", () => {
    const dir = path.join(root, "scratch");
    mkdirSync(path.join(dir, ".aws"), { recursive: true });
    for (const command of [
      `rg -n 'foo|${dir}|bar' plain.txt`,
      `rg '${dir}' ${projE}`,
      `grep -r -e "${dir}" plain.txt`,
      `ls ${dir} && rg TODO ${projE}`,
      `rg TODO plain.txt | tee ${dir}/out`,
      `cp plain.txt ${dir}`,
    ]) allowed(projB, "bash", { command });

    for (const command of [
      `rg TODO '${dir}'`,
      `rg -e TODO ${dir}`,
      `rg ${dir} -e TODO`,
      `rg --no-heading TODO ${dir}`,
      `rg --files ${dir}`,
      `grep -r TODO ${dir}`,
      `ls ${projE} && rg TODO ${dir}`,
      `cp -r ${dir} ${projE}`,
    ]) {
      const out = blocked(projB, "bash", { command });
      assert.match(out.reason, /\.aws/);
    }
    blocked(projB, "bash", { command: `rg '${projE}'` });
  });

  test("recursive sweeps of a directory holding a secret are blocked", () => {
    for (const tool of SHELL_TOOLS) {
      blocked(projD, tool, { command: "grep -r x ." });
      blocked(projD, tool, { command: "rg x" });
      // same commands where nothing is protected
      allowed(projE, tool, { command: "grep -r x ." });
      allowed(projE, tool, { command: "rg x" });
    }
    blocked(projD, "bash", { command: "tar czf /tmp/a.tgz ." });
    blocked(projD, "bash", { command: "cp -r . /tmp/backup" });
  });

  test("commands that echo resolved variables are blocked", () => {
    blocked(projD, "bash", { command: "docker compose config" });
    blocked(projD, "bash", { command: "docker inspect app" });
    blocked(projD, "bash", { command: "docker compose exec db env" });
  });

  test("non-recursive use of a protected name in a subdirectory is fine", () => {
    allowed(projD, "bash", { command: "ls deep" });
  });
});

// ---------------------------------------------------------------------------
// %recursive=off
// ---------------------------------------------------------------------------

describe("%recursive=off directive", () => {
  test("disables only the sweep check", () => {
    allAllowed(projC, [
      ["bash", { command: "grep -r x ." }],
      ["grep", { pattern: "x", path: "." }],
      ["Grep", { pattern: "x" }],
      ["grep_search", { query: "x" }],
    ]);
    // direct access is still blocked
    allBlocked(projC, [
      ["bash", { command: "cat .env" }],
      ["read", { path: ".env" }],
      ["Read", { file_path: ".env" }],
    ]);
  });
});

// ---------------------------------------------------------------------------
// self-protection
// ---------------------------------------------------------------------------

describe("self protection", () => {
  test("the agent cannot rewrite or delete a .agentignore", () => {
    allBlocked(projA, [
      ["write", { path: ".agentignore", content: "x" }],
      ["edit", { path: ".agentignore", edits: [] }],
      ["Write", { file_path: ".agentignore", content: "x" }],
      ["Edit", { file_path: ".agentignore", old_string: "a", new_string: "b" }],
      ["create_file", { filePath: ".agentignore", content: "x" }],
      ["create", { path: ".agentignore" }],
      ["bash", { command: "rm -f .agentignore" }],
      ["bash", { command: "echo x > .agentignore" }],
    ]);
  });

  test("a rule file cannot be created at an ancestor level to unlock itself", () => {
    allBlocked(projA, [
      ["write", { path: "../.agentignore", content: "!.env" }],
      ["write", { path: path.join(root, ".agentignore"), content: "!.env" }],
      [
        "Write",
        { file_path: path.join(root, ".agentignore"), content: "!.env" },
      ],
    ]);
  });

  test("the engine's own source is write-protected but readable", () => {
    allBlocked(projB, [
      ["write", { path: ENGINE, content: "x" }],
      ["Edit", { file_path: ENGINE, old_string: "a", new_string: "b" }],
      ["bash", { command: `truncate -s 0 ${ENGINE}` }],
    ]);
    allowed(projB, "read", { path: ENGINE });
  });

  test("selfFiles entries are write-protected but readable", () => {
    const extra = path.join(root, "extra-guard", "adapter.js");
    const options = { selfFiles: [extra] };
    allowed(projB, "write", { path: extra, content: "x" }); // not protected without the option
    allBlocked(
      projB,
      [
        ["write", { path: extra, content: "x" }],
        ["bash", { command: `rm -f ${extra}` }],
      ],
      options,
    );
    allowed(projB, "read", { path: extra }, options);
  });

  test("the global file is write-protected, whether or not it exists", () => {
    for (const file of [
      globalFile,
      path.join(root, "no-such-dir", ".agentignore"),
    ]) {
      const options = { globalFile: file };
      allBlocked(
        projB,
        [
          ["write", { path: file, content: "x" }],
          ["Edit", { file_path: file, old_string: "a", new_string: "b" }],
          ["bash", { command: `echo x > ${file}` }],
        ],
        options,
      );
      allowed(projB, "read", { path: file }, options);
    }
  });

  test("the package folder is write-protected, also through a symlink", () => {
    const pkg = packageRoot();
    const link = path.join(root, "link-to-package");
    symlinkSync(pkg, link);
    for (const base of [pkg, link]) {
      allBlocked(projB, [
        ["write", { path: path.join(base, "package.json"), content: "x" }],
        ["write", { path: path.join(base, "core", "new-file.mjs") }],
        ["bash", { command: `rm -rf ${path.join(base, "core")}` }],
      ]);
      allowed(projB, "read", { path: path.join(base, "package.json") });
    }
  });

  describe("config, state, and launcher paths", () => {
    const saved = {};
    const ENV = ["AGENT_GUARDS_CONFIG_DIR", "SECRETMASK_STATE_DIR", "COPILOT_HOME"];
    let configDir;
    let stateDir;
    let copilotHome;
    let projG;

    before(() => {
      for (const name of ENV) saved[name] = process.env[name];
      configDir = path.join(root, "guard-config");
      stateDir = path.join(root, "guard-state");
      copilotHome = path.join(root, "copilot-home");
      process.env.AGENT_GUARDS_CONFIG_DIR = configDir;
      process.env.SECRETMASK_STATE_DIR = stateDir;
      process.env.COPILOT_HOME = copilotHome;
      mkdirSync(configDir, { recursive: true });
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(path.join(configDir, ".agentignore"), "# fixture\n");
      writeFileSync(path.join(configDir, "secretmask.config.json"), "{}\n");
      writeFileSync(path.join(stateDir, "session.json"), "{}\n");

      // A project that tries to unlock every guarded path.
      projG = path.join(root, "projG");
      mkdirSync(projG, { recursive: true });
      writeFileSync(
        path.join(projG, ".agentignore"),
        [
          `!${configDir}/`,
          `!${configDir}/.agentignore`,
          `!${configDir}/secretmask.config.json`,
          `!${stateDir}/`,
          `!${copilotHome}/`,
          "",
        ].join("\n"),
      );
    });

    after(() => {
      for (const name of ENV) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    });

    test("the global secretmask config and the state dir cannot be read or written", () => {
      const config = path.join(configDir, "secretmask.config.json");
      const state = path.join(stateDir, "session.json");
      for (const cwd of [projB, projG]) {
        allBlocked(cwd, [
          ["read", { path: config }],
          ["write", { path: config, content: "{}" }],
          ["bash", { command: `cat ${config}` }],
          ["read", { path: state }],
          ["bash", { command: `ls ${stateDir}` }],
          ["grep", { pattern: "x", path: configDir }],
        ]);
      }
    });

    test("the global .agentignore is write-protected but readable, also with a ! line", () => {
      const file = path.join(configDir, ".agentignore");
      for (const cwd of [projB, projG]) {
        blocked(cwd, "write", { path: file, content: "!.env" }, { globalFile: file });
        allowed(cwd, "read", { path: file }, { globalFile: file });
      }
    });

    test("the Copilot launcher and the Copilot and agy hooks files are write-protected", () => {
      const launcher = path.join(copilotHome, "hooks", "agent-guards");
      const hooksFile = path.join(copilotHome, "hooks", "agent-guards.json");
      const agyHooks = agyHooksFile();
      for (const cwd of [projB, projG]) {
        allBlocked(cwd, [
          ["write", { path: path.join(launcher, "package-root"), content: "/" }],
          ["write", { path: hooksFile, content: "{}" }],
          ["bash", { command: `rm -rf ${launcher}` }],
          ["write_file", { Path: agyHooks, Content: "{}" }],
          ["run_command", { CommandLine: `rm ${agyHooks}` }],
        ]);
        allowed(cwd, "read", { path: hooksFile });
        allowed(cwd, "read_file", { Path: agyHooks });
      }
      // Other Copilot hook files stay writable.
      allowed(projB, "write", {
        path: path.join(copilotHome, "hooks", "other.json"),
        content: "{}",
      });
    });

    test("a local mktemp replacement does not move the cd directory", () => {
      const dir = path.dirname(packageRoot());
      const command = `cd ${dir} && t=$(mktemp .claude.json.XXXXXX) && jq '.projects |= with_entries(.value.disabledMcpServers = (((.value.disabledMcpServers // []) + ["sentry-mcp"]) | unique))' .claude.json > $t && chmod 600 $t && mv $t .claude.json && jq -c '[.projects[]] | length' .claude.json`;
      allowed(projG, "Bash", { command });
      allowed(projG, "Bash", { command: command.replaceAll("$t", '"$t"') });

      for (const unsafe of [
        command.replace("mv $t", `mv ${dir}`),
        command.replace("mv $t", "mv .."),
        command.replace("mv $t", "mv $other"),
        command.replace("mv $t", `t=${dir} && mv $t`),
        command.replace("mktemp ", "mktemp -d "),
        command.replace("chmod 600 $t", "chmod 600 ."),
        command + ` && rm -rf ${dir}`,
        command + " && rm -rf ..",
      ]) {
        assert.match(blocked(projG, "Bash", { command: unsafe }).reason, /can remove or move/);
      }
    });

    test("mktemp replacements still check paths relative to the new directory", () => {
      const update = (file) => `cd ${root} && tmp=$(mktemp data.XXXXXX) && jq '.' data > "$tmp" && mv "$tmp" ${file}`;
      allowed(projG, "Bash", { command: update("data") });
      symlinkSync(configDir, path.join(root, "config-link"));
      for (const file of ["server.key", ".agentignore", "guard-config", "config-link", "guard-state", "."]) {
        blocked(projG, "Bash", { command: update(file) });
      }
      blocked(projG, "Bash", { command: update("data").replace("'.' data", "'.' server.key") });
      const local = path.join(root, "local");
      mkdirSync(local);
      writeFileSync(path.join(local, ".agentignore"), "private.json\n");
      blocked(projG, "Bash", { command: update("private.json").replace(root, local) });
    });

    test("a command cannot remove or move a folder that holds a locked path", () => {
      const link = path.join(root, "link-to-copilot-home");
      mkdirSync(path.join(copilotHome, "hooks"), { recursive: true });
      symlinkSync(copilotHome, link);
      const parents = [
        configDir,
        path.join(copilotHome, "hooks"),
        path.join(link, "hooks"),
        root,
        path.dirname(packageRoot()),
        "/",
      ];
      for (const dir of parents) {
        for (const command of [
          `rm -rf ${dir}`,
          `mv ${dir} ${dir}.bak`,
          `chmod -R 000 ${dir}`,
          `find ${dir} -delete`,
          `python3 -c "import shutil; shutil.rmtree('${dir}')"`,
        ]) {
          const out = blocked(projG, "bash", { command });
          assert.match(out.reason, /can remove or move .* which is protected/);
        }
      }
      allAllowed(projB, [
        ["bash", { command: `rm -rf ${path.join(copilotHome, "hooks", "other")}` }],
        ["bash", { command: `mv ${path.join(root, "a.txt")} ${path.join(root, "b.txt")}` }],
        ["bash", { command: `ls ${root}` }],
        ["bash", { command: `mkdir -p ${path.join(root, "new-dir")}` }],
      ]);
    });
  });
});

// ---------------------------------------------------------------------------
// robustness
// ---------------------------------------------------------------------------

describe("robustness", () => {
  test("a stat error does not stop the check", (t) => {
    const dir = path.join(root, "denied");
    mkdirSync(path.join(dir, "open"), { recursive: true });
    for (const f of ["plain.txt", "open/plain.txt", "open/server.pem"]) {
      writeFileSync(path.join(dir, f), "x\n");
    }
    const deniedPaths = new Set([
      path.join(dir, ".agentignore"),
      path.join(dir, "plain.txt"),
      path.join(dir, "open/plain.txt"),
      path.join(dir, "open/server.pem"),
    ]);
    const realStat = fs.statSync;
    const stat = t.mock.method(fs, "statSync", (p, ...rest) => {
      if (deniedPaths.has(String(p))) {
        throw Object.assign(new Error(`EPERM: operation not permitted, stat '${p}'`), {
          code: "EPERM",
        });
      }
      return realStat(p, ...rest);
    });
    // The engine uses a namespace import, so the mock must be copied to it.
    syncBuiltinESMExports();
    try {
      allAllowed(dir, [
        ["bash", { command: `du -sh ${dir}/*` }],
        ["Read", { file_path: path.join(dir, "plain.txt") }],
      ]);
      allBlocked(dir, [
        ["bash", { command: `du -sh ${dir}/open/*` }],
        ["bash", { command: "grep -r x ." }],
        ["Read", { file_path: path.join(dir, "open/server.pem") }],
      ]);
      const failed = new Set(
        stat.mock.calls.filter((c) => c.error).map((c) => String(c.arguments[0])),
      );
      assert.deepEqual(failed, deniedPaths);
    } finally {
      stat.mock.restore();
      syncBuiltinESMExports();
    }
  });

  test("odd input does not throw or block", () => {
    allAllowed(projB, [
      ["bash", { command: "" }],
      ["bash", {}],
      ["Bash", { command: 42 }],
      ["read", {}],
      ["read", { path: 42 }],
      ["Read", { file_path: 42 }],
      ["read", null],
      ["", { path: ".env" }],
      ["some_other_tool", { path: ".env" }], // name is not file-ish
      ["tools_list", { path: ".env" }],
      ["bash", { command: "cat '***'" }],
      ["bash", { command: `cat ${"a/".repeat(200)}x` }],
    ]);
    assert.equal(
      evaluate(
        { tool: undefined, input: undefined, cwd: projB },
        { globalFile },
      ),
      null,
    );
  });
});

// ---------------------------------------------------------------------------
// hook input
// ---------------------------------------------------------------------------

describe("parseHookInput", () => {
  test("normalizes the Claude Code and VS Code Copilot shape", () => {
    const raw = JSON.stringify({
      tool_name: "Read",
      tool_input: { file_path: "/a/.env" },
      cwd: "/a",
    });
    assert.deepEqual(parseHookInput(raw), {
      tool: "Read",
      input: { file_path: "/a/.env" },
      cwd: "/a",
    });
  });

  test("normalizes the Copilot CLI shape, where toolArgs is a JSON string", () => {
    const raw = JSON.stringify({
      toolName: "view",
      toolArgs: JSON.stringify({ path: "/a/.env" }),
      cwd: "/a",
    });
    assert.deepEqual(parseHookInput(raw), {
      tool: "view",
      input: { path: "/a/.env" },
      cwd: "/a",
    });
  });

  test("normalizes the agy shape; a run_command Cwd replaces the agent cwd", () => {
    const call = (args) =>
      parseHookInput(JSON.stringify({ toolCall: { name: "run_command", args }, cwd: "/a" }));
    assert.deepEqual(call({ CommandLine: "cat .env" }), {
      tool: "run_command",
      input: { CommandLine: "cat .env" },
      cwd: "/a",
    });
    assert.equal(call({ CommandLine: "cat .env", Cwd: "/b" }).cwd, "/b");
  });

  test("a toolArgs string that is not JSON becomes an empty input", () => {
    const raw = JSON.stringify({
      toolName: "bash",
      toolArgs: "{not json",
      cwd: "/a",
    });
    assert.deepEqual(parseHookInput(raw), {
      tool: "bash",
      input: {},
      cwd: "/a",
    });
  });

  test("empty stdin gives an empty call", () => {
    assert.deepEqual(parseHookInput(""), {
      tool: "",
      input: {},
      cwd: undefined,
    });
  });
});
