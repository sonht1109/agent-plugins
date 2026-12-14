import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import {
  CACHE_TTL_MS,
  ERROR_TTL_MS,
  STALE_MAX_AGE_MS,
  cacheFile,
  fetchCopilotQuota,
  getCopilotQuota,
  lockFile,
  parseCopilotQuota,
  refreshCopilotQuota,
  refreshCopilotQuotaInBackground,
} from "../core/copilot-quota.mjs";
import { NOW, tempDir } from "./helpers.mjs";

const BUSINESS_RESPONSE = {
  copilot_plan: "business",
  quota_reset_date: "2027-01-01",
  quota_reset_date_utc: "2027-01-01T00:00:00.000Z",
  token_based_billing: true,
  quota_snapshots: {
    chat: { unlimited: true, entitlement: 0, remaining: 0, percent_remaining: 100 },
    completions: { unlimited: true, entitlement: 0, remaining: 0, percent_remaining: 100 },
    premium_interactions: {
      overage_count: 0,
      overage_permitted: true,
      percent_remaining: 92.9,
      quota_remaining: 12085.1,
      unlimited: false,
      has_quota: true,
      quota_reset_at: 0,
      token_based_billing: true,
      credits_used: 999,
      remaining: 12085,
      entitlement: 13000,
    },
  },
};

test("copilot-quota: parseCopilotQuota maps token-based business quota", () => {
  const q = parseCopilotQuota(BUSINESS_RESPONSE);
  assert.deepEqual(q, {
    unlimited: false,
    usedPercent: 7.1,
    percentRemaining: 92.9,
    used: 999,
    remaining: 12085,
    entitlement: 13000,
    overage: 0,
    tokenBased: true,
    resetsAt: Date.parse("2027-01-01T00:00:00.000Z"),
  });
});

test("copilot-quota: parseCopilotQuota handles legacy requests, overage, chat fallback, unlimited, and bad input", () => {
  const legacy = parseCopilotQuota({
    quota_reset_date: "2027-01-01",
    quota_snapshots: {
      premium_interactions: {
        entitlement: 300,
        remaining: 0,
        overage_count: 25,
        percent_remaining: 0,
        unlimited: false,
      },
    },
  });
  assert.equal(legacy.usedPercent, 100);
  assert.equal(legacy.used, 325);
  assert.equal(legacy.overage, 25);
  assert.equal(legacy.tokenBased, false);

  const freePlan = parseCopilotQuota({
    quota_snapshots: {
      chat: { entitlement: 50, remaining: 30, unlimited: false },
    },
  });
  assert.equal(freePlan.usedPercent, 40);
  assert.equal(freePlan.used, 20);
  assert.equal(freePlan.entitlement, 50);

  assert.deepEqual(parseCopilotQuota({ quota_snapshots: { premium_interactions: { unlimited: true } } }), {
    unlimited: true,
  });
  assert.equal(parseCopilotQuota(null), null);
  assert.equal(parseCopilotQuota({}), null);
});

test("copilot-quota: fetchCopilotQuota uses gh first, and falls back to token fetch when gh is missing", async () => {
  let fetchCalled = false;
  const fromGh = await fetchCopilotQuota({
    execGh: async () => ({ ok: true, stdout: JSON.stringify(BUSINESS_RESPONSE) }),
    fetchFn: async () => {
      fetchCalled = true;
      return { ok: true, json: async () => ({}) };
    },
  });
  assert.equal(fromGh.ok, true);
  assert.equal(fromGh.quota.entitlement, 13000);
  assert.equal(fetchCalled, false);

  let authHeader = "";
  const fromToken = await fetchCopilotQuota({
    env: { GH_TOKEN: "test-token" },
    execGh: async () => ({ ok: false, notFound: true }),
    fetchFn: async (_url, init) => {
      authHeader = init.headers.Authorization;
      return { ok: true, json: async () => BUSINESS_RESPONSE };
    },
  });
  assert.equal(fromToken.ok, true);
  assert.equal(authHeader, "Bearer test-token");
  assert.equal(fromToken.quota.used, 999);

  const failed = await fetchCopilotQuota({
    env: {},
    execGh: async () => ({ ok: false, notFound: false }),
  });
  assert.deepEqual(failed, { ok: false, quota: null });
});

test("copilot-quota: cache hit skips refresh, stale triggers refresh, transient errors keep last value", async () => {
  const dir = tempDir("agent-statusline-copilot-quota-");
  let refreshes = 0;
  const triggerRefresh = () => {
    refreshes += 1;
  };

  // Cold cache returns null immediately and triggers a background refresh.
  assert.equal(await getCopilotQuota({ cacheDir: dir, now: NOW, triggerRefresh }), null);
  assert.equal(refreshes, 1);

  // Populate cache.
  const quota = parseCopilotQuota(BUSINESS_RESPONSE);
  await refreshCopilotQuota({
    cacheDir: dir,
    now: NOW,
    fetchQuota: async () => ({ ok: true, quota }),
  });

  // Fresh cache returns the value without refreshing.
  assert.deepEqual(await getCopilotQuota({ cacheDir: dir, now: NOW + CACHE_TTL_MS - 1, triggerRefresh }), quota);
  assert.equal(refreshes, 1);

  // Stale cache returns the old value immediately and triggers a refresh.
  assert.deepEqual(await getCopilotQuota({ cacheDir: dir, now: NOW + CACHE_TTL_MS + 1, triggerRefresh }), quota);
  assert.equal(refreshes, 2);

  // Transient error preserves the last good quota and respects ERROR_TTL_MS.
  const errAt = NOW + CACHE_TTL_MS + 5000;
  await refreshCopilotQuota({
    cacheDir: dir,
    now: errAt,
    fetchQuota: async () => ({ ok: false, quota: null }),
  });
  assert.deepEqual(await getCopilotQuota({ cacheDir: dir, now: errAt + ERROR_TTL_MS - 1, triggerRefresh }), quota);
  assert.equal(refreshes, 2);

  // After STALE_MAX_AGE_MS, the expired value is no longer shown.
  assert.equal(await getCopilotQuota({ cacheDir: dir, now: NOW + STALE_MAX_AGE_MS + 1, triggerRefresh }), null);
  assert.equal(refreshes, 3);
  assert.ok(fs.existsSync(cacheFile(dir)));
});

test("copilot-quota: background refresh respects an active lock file", async () => {
  const dir = tempDir("agent-statusline-copilot-lock-");
  fs.writeFileSync(lockFile(dir), "12345");
  const started = await refreshCopilotQuotaInBackground(dir, Date.now());
  assert.equal(started, false);
});
