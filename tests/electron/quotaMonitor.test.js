'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createHistoryDatabase } = require('../../src/electron/limits/historyDatabase');
const {
  createGlobalResetRadar,
  normalizeAntigravityRadar,
  normalizeCodexRadar,
  pickZhText
} = require('../../src/electron/limits/globalResetRadar');
const { createQuotaMonitorNotifier } = require('../../src/electron/limits/monitorNotifier');

const repoRoot = path.join(__dirname, '..', '..');

test('historyDatabase.queryMonitorRange returns historical points and backfilled refills', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-qm-'));
  const dbPath = path.join(dir, 'limits-history.sqlite');
  const db = createHistoryDatabase(dbPath);
  try {
    const base = Date.now() - 4 * 60 * 60 * 1000;
    const streamId = 'agy-gemini-5h';
    db.record([
      {
        account: 'acc-1',
        source: 'src-1',
        snapshotAt: base,
        windows: [{ id: streamId, point: { at: base, value: 90, unit: 'pp', balance: true, reset: base + 3600_000, interval: 60_000 } }]
      },
      {
        account: 'acc-1',
        source: 'src-1',
        snapshotAt: base + 30 * 60_000,
        windows: [{ id: streamId, point: { at: base + 30 * 60_000, value: 40, unit: 'pp', balance: true, reset: base + 3600_000, interval: 60_000 } }]
      },
      {
        account: 'acc-1',
        source: 'src-1',
        snapshotAt: base + 70 * 60_000,
        windows: [{ id: streamId, point: { at: base + 70 * 60_000, value: 100, unit: 'pp', balance: true, reset: base + 6 * 3600_000, interval: 60_000 } }]
      }
    ], base + 70 * 60_000);

    const result = db.queryMonitorRange([
      {
        id: streamId,
        key: 'gemini-5h',
        provider: 'antigravity',
        providerLabel: 'Antigravity',
        account: 'test@example.com',
        window: { label: 'Gemini 5-hour' },
        unit: 'pp',
        balance: true
      }
    ], { span: '24h' }, Date.now());

    assert.equal(result.span, '24h');
    assert.equal(result.windows.length, 1);
    assert.ok(result.windows[0].points.length >= 3);
    assert.ok(result.refills.length >= 1, 'should backfill historical refill from balance jump / reset advance');
    assert.equal(result.refills[0].provider, 'antigravity');
    assert.equal(result.refills[0].toValue, 100);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('globalResetRadar normalizes Chinese Antigravity tweets and Codex scheduled resets', async () => {
  assert.equal(pickZhText({ text: 'EN', textI18n: { 'zh-CN': '官方已重置 Gemini 额度' } }), '官方已重置 Gemini 额度');

  const agy = normalizeAntigravityRadar(
    {
      dropLikelihoodPct: 68,
      averageIntervalDays: 6.4,
      medianIntervalDays: 5.5,
      latestReset: {
        id: 'tw-1',
        author: '_mohansolo',
        resetAt: '2026-12-01T10:00:00Z',
        text: 'Resetting Gemini quotas now',
        textI18n: { 'zh-CN': '现已为所有用户重置 Gemini 额度' },
        pools: ['Gemini'],
        tweetUrl: 'https://x.com/_mohansolo/status/123'
      }
    },
    [],
    null,
    '2026-12-03T00:00:00Z'
  );
  assert.equal(agy.status, 'ok');
  assert.equal(agy.dropLikelihoodPct, 68);
  assert.equal(agy.latest.textZh, '现已为所有用户重置 Gemini 额度');
  assert.deepEqual(agy.latest.pools, ['Gemini']);

  const codex = normalizeCodexRadar(
    {
      scheduledReset: {
        status: 'scheduled',
        scheduledFor: '2026-12-05T18:00:00Z',
        resetType: 'banked'
      }
    },
    [{ id: 'cx-1', author: 'thsottiaux', resetAt: '2026-11-28T10:00:00Z', text: 'Banked reset live' }],
    '2026-12-03T00:00:00Z'
  );
  assert.equal(codex.status, 'ok');
  assert.equal(codex.scheduledResetType, 'banked');
  assert.equal(codex.history.length, 1);

  const radar = createGlobalResetRadar({
    fetchImpl: async () => null
  });
  const offline = await radar.get({ force: true });
  assert.equal(offline.antigravity.status, 'unavailable');
  assert.equal(offline.codex.status, 'unavailable');
});

test('monitorNotifier ignores stale/error providers and fires real refill, low-quota, and official drop alerts', () => {
  const notices = [];
  const notifier = createQuotaMonitorNotifier({
    notify: (n) => notices.push(n),
    now: () => 1700000000000
  });
  const prefs = {
    notifyOfficialDrop: true,
    notifyLocalRefill: true,
    notifyLowQuota: true,
    lowQuotaThreshold: 15
  };

  // Seed baseline (no notifications on first reading)
  notifier.evaluateLimits({
    providers: [{
      provider: 'antigravity',
      label: 'Antigravity',
      accountKey: 'acc-1',
      status: 'ok',
      stale: false,
      updatedAt: '2026-12-03T00:00:00Z',
      windows: [{ label: 'Gemini 5-hour', remainingPercent: 50, resetsAt: '2026-12-03T05:00:00Z' }]
    }]
  }, prefs);
  assert.equal(notices.length, 0);

  // Stale or error reading must NEVER trigger alerts
  notifier.evaluateLimits({
    providers: [{
      provider: 'antigravity',
      label: 'Antigravity',
      accountKey: 'acc-1',
      status: 'error',
      stale: true,
      updatedAt: '2026-12-03T00:01:00Z',
      windows: [{ label: 'Gemini 5-hour', remainingPercent: 0 }]
    }]
  }, prefs);
  assert.equal(notices.length, 0);

  // Real drop below 15% triggers low-quota alert
  notifier.evaluateLimits({
    providers: [{
      provider: 'antigravity',
      label: 'Antigravity',
      accountKey: 'acc-1',
      status: 'ok',
      stale: false,
      updatedAt: '2026-12-03T00:02:00Z',
      windows: [{ label: 'Gemini 5-hour', remainingPercent: 10, resetsAt: '2026-12-03T05:00:00Z' }]
    }]
  }, prefs);
  assert.equal(notices.length, 1);
  assert.match(notices[0].title, /低额度预警/);

  // Real refill to 100% triggers refill alert
  notifier.evaluateLimits({
    providers: [{
      provider: 'antigravity',
      label: 'Antigravity',
      accountKey: 'acc-1',
      status: 'ok',
      stale: false,
      updatedAt: '2026-12-03T05:01:00Z',
      windows: [{ label: 'Gemini 5-hour', remainingPercent: 100, resetsAt: '2026-12-03T10:00:00Z' }]
    }]
  }, prefs);
  assert.equal(notices.length, 2);
  assert.match(notices[1].title, /额度已刷新/);
  assert.equal(notifier.getLiveRefills().length, 1);

  // Official drop: first seed silent, second new id alerts
  notifier.evaluateGlobalRadar({
    antigravity: { status: 'ok', latest: { id: 'drop-1', textZh: '旧公告' } }
  }, prefs);
  assert.equal(notices.length, 2);
  notifier.evaluateGlobalRadar({
    antigravity: { status: 'ok', latest: { id: 'drop-2', textZh: '新空投已发放' } }
  }, prefs);
  assert.equal(notices.length, 3);
  assert.match(notices[2].title, /官方全局重置通知/);
});

test('renderer and main wire Quota Trends and Refresh Monitor pages without violating constraints', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'src', 'electron', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /id="quotaTrendsPanel"/);
  assert.match(html, /id="refreshMonitorPanel"/);
  assert.match(html, /<script src="quotaMonitorViews\.js"><\/script>/);

  const preload = fs.readFileSync(path.join(repoRoot, 'src', 'electron', 'preload.js'), 'utf8');
  assert.match(preload, /getQuotaMonitorHistory:/);
  assert.match(preload, /getGlobalResetRadar:/);
  assert.match(preload, /refreshQuotaMonitorNow:/);
  assert.match(preload, /openExternalUrl:/);
});
