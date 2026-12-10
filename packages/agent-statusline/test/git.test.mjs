import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  getGitInfo,
  lockFile,
  parseShortstat,
  parseStatus,
  refreshInBackground,
  runGit,
  stripCredentials,
} from "../core/git.mjs";
import { tempDir } from "./helpers.mjs";

const STATUS = [
  "# branch.oid 1f27839abcdef0123456789abcdef0123456789",
  "# branch.head main",
  "# branch.upstream origin/main",
  "# branch.ab +2 -1",
  "1 M. N... 100644 100644 100644 aaa bbb staged.txt",
  "1 .M N... 100644 100644 100644 aaa bbb unstaged.txt",
  "1 MM N... 100644 100644 100644 aaa bbb both.txt",
  "2 R. N... 100644 100644 100644 aaa bbb R100 new.txt\told.txt",
  "u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.txt",
  "? new-file.txt",
  "! ignored.txt",
  "",
].join("\n");

test("git: parseStatus reads branch, sha, ahead/behind, and file counts", () => {
  assert.deepEqual(parseStatus(STATUS), {
    branch: "main",
    sha: "1f27839",
    ahead: 2,
    behind: 1,
    staged: 4,
    unstaged: 3,
    untracked: 1,
  });
  const detached = parseStatus("# branch.oid (initial)\n# branch.head (detached)\n");
  assert.equal(detached.branch, "HEAD");
  assert.equal(detached.sha, null);
});

test("git: parseShortstat and stripCredentials", () => {
  assert.deepEqual(parseShortstat(" 3 files changed, 10 insertions(+), 4 deletions(-)"), { insertions: 10, deletions: 4 });
  assert.deepEqual(parseShortstat(" 1 file changed, 1 insertion(+)"), { insertions: 1, deletions: 0 });
  assert.deepEqual(parseShortstat(""), { insertions: 0, deletions: 0 });
  assert.equal(stripCredentials("https://user:tok@example.com/a/b.git"), "https://example.com/a/b.git");
  assert.equal(stripCredentials("https://example.com/a/b.git"), "https://example.com/a/b.git");
  assert.equal(stripCredentials("git@example.com:a/b.git"), "git@example.com:a/b.git");
});

/** A fake git runner. `replies` maps a command's first argument to a result. */
function fakeRun(replies) {
  const calls = [];
  const run = async (args) => {
    calls.push(args.join(" "));
    return replies[args[0]] ?? { ok: false, stdout: "" };
  };
  return { run, calls };
}

const OK_STATUS = { ok: true, stdout: STATUS };

test("git: only the needed commands run, and a fresh cache runs none", async () => {
  const cacheDir = tempDir();
  const { run, calls } = fakeRun({ status: OK_STATUS });
  const first = await getGitInfo("/repo", ["status"], { cacheDir, now: 1000, run });
  assert.deepEqual(calls, ["status --porcelain=v2 --branch"]);
  assert.equal(first.branch, "main");
  assert.equal(first.isRepo, true);

  const again = await getGitInfo("/repo", ["status"], { cacheDir, now: 2500, run });
  assert.equal(calls.length, 1);
  assert.deepEqual(again, first);

  await getGitInfo("/repo", ["status"], { cacheDir, now: 3500, run });
  assert.equal(calls.length, 2, "a stale cache runs git again");
  await getGitInfo("/repo", ["status", "root"], { cacheDir, now: 3600, run });
  assert.equal(calls.length, 4, "a command that is not in the cache runs git again");
  assert.deepEqual(fs.readdirSync(cacheDir).filter((f) => f.endsWith(".tmp")), []);
});

test("git: a timeout gives the old value, or hidden when there is no cache", async () => {
  const cacheDir = tempDir();
  await getGitInfo("/repo", ["status"], { cacheDir, now: 1000, run: fakeRun({ status: OK_STATUS }).run });
  const slow = fakeRun({ status: { ok: false, stdout: "", timedOut: true } }).run;
  let timeouts = 0;
  const onTimeout = () => {
    timeouts += 1;
  };
  const old = await getGitInfo("/repo", ["status"], { cacheDir, now: 9000, run: slow, onTimeout });
  assert.equal(old.branch, "main");
  const none = await getGitInfo("/other", ["status"], { cacheDir, now: 9000, run: slow, onTimeout });
  assert.equal(none.hidden, true);
  assert.equal(timeouts, 2);
});

test("git: not a repo gives isRepo false, and old temp files are removed", async () => {
  const cacheDir = tempDir();
  const temp = path.join(cacheDir, "git-x.json.1.tmp");
  fs.writeFileSync(temp, "");
  fs.utimesSync(temp, 0, 0);
  const info = await getGitInfo("/tmp", ["status", "diff"], { cacheDir, now: Date.now(), run: fakeRun({}).run });
  assert.equal(info.isRepo, false);
  assert.equal(info.branch, null);
  assert.equal(fs.existsSync(temp), false);
});

const hasGit = spawnSync("git", ["--version"]).status === 0;

test("git: counts in a real repo", { skip: !hasGit && "git is not installed" }, async () => {
  const repo = tempDir();
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "1\n");
  git("add", "a.txt");
  git("commit", "-q", "-m", "first");
  fs.writeFileSync(path.join(repo, "a.txt"), "1\n2\n");
  fs.writeFileSync(path.join(repo, "b.txt"), "new\n");
  fs.writeFileSync(path.join(repo, "c.txt"), "staged\n");
  git("add", "c.txt");

  const info = await getGitInfo(repo, ["status", "diff", "root"], { cacheDir: tempDir() });
  assert.equal(info.branch, "main");
  assert.match(info.sha, /^[0-9a-f]{7}$/);
  assert.deepEqual([info.staged, info.unstaged, info.untracked], [1, 1, 1]);
  assert.deepEqual([info.insertions, info.deletions], [2, 0]);
  assert.equal(info.root, path.basename(repo));

  // The background refresh writes the cache and removes its lock. A second start is blocked by the lock.
  const cacheDir = tempDir();
  assert.equal(await refreshInBackground(cacheDir, repo, ["status"]), true);
  assert.equal(await refreshInBackground(cacheDir, repo, ["status"]), false);
  const lock = lockFile(cacheDir, repo);
  for (let i = 0; i < 100 && fs.existsSync(lock); i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(lock), false, "the refresh removes its lock");
  const cached = await getGitInfo(repo, ["status"], { cacheDir, run: fakeRun({}).run });
  assert.equal(cached.branch, "main");
});

test("git: runGit sets GIT_OPTIONAL_LOCKS=0 and reports a timeout", { skip: process.platform === "win32" }, async () => {
  const bin = tempDir();
  const stub = path.join(bin, "git");
  fs.writeFileSync(stub, '#!/bin/sh\n[ "$1" = slow ] && sleep 2\necho "locks=$GIT_OPTIONAL_LOCKS"\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  try {
    assert.deepEqual(await runGit(["x"], bin), { ok: true, stdout: "locks=0\n" });
    const slow = await runGit(["slow"], bin, 100);
    assert.equal(slow.ok, false);
    assert.equal(slow.timedOut, true);
  } finally {
    process.env.PATH = oldPath;
  }
});
