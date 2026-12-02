'use strict';

const { limitWindowKey } = require('../../shared/limits/usageItems');
const { historyReadings } = require('../renderer/limits/historyModel');

function clampThreshold(value, fallback = 15) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(95, n));
}

function createQuotaMonitorNotifier({ notify = () => {}, now = Date.now } = {}) {
  const windowState = new Map();
  const alertedLow = new Set();
  const seenOfficial = new Map();
  const liveRefills = [];

  function evaluateLimits(limits, prefs = {}) {
    const events = [];
    const notifyRefill = prefs.notifyLocalRefill === true;
    const notifyLow = prefs.notifyLowQuota === true;
    const threshold = clampThreshold(prefs.lowQuotaThreshold, 15);

    for (const provider of limits?.providers || []) {
      if (!provider || provider.status !== 'ok' || provider.stale) continue;
      const updatedAtMs = Date.parse(provider.updatedAt);
      if (!Number.isFinite(updatedAtMs)) continue;
      const providerLabel = provider.label || provider.provider || 'Unknown';
      const account = provider.accountDisplayName || provider.accountEmail || provider.accountName || provider.accountLabel || '';

      for (const win of provider.windows || []) {
        const { primary } = historyReadings(win);
        if (!primary || !Number.isFinite(primary.value)) continue;
        const wKey = limitWindowKey(win);
        const stateKey = `${provider.provider}|${provider.accountKey || account}|${wKey}`;
        const remainingPct = primary.unit === 'pp'
          ? (primary.balance ? primary.value : Math.max(0, 100 - primary.value))
          : null;
        const resetAtMs = Number.isFinite(Date.parse(win.resetsAt)) ? Date.parse(win.resetsAt) : null;
        const prev = windowState.get(stateKey);

        windowState.set(stateKey, {
          value: primary.value,
          balance: primary.balance,
          unit: primary.unit,
          remainingPct,
          resetAtMs,
          updatedAtMs
        });

        // First observation seeds baseline; never fire spurious alerts on startup.
        if (!prev) {
          if (remainingPct !== null && remainingPct < threshold) alertedLow.add(stateKey);
          continue;
        }
        if (updatedAtMs < prev.updatedAtMs) continue;

        const resetAdvanced = prev.resetAtMs !== null && resetAtMs !== null && resetAtMs > prev.resetAtMs + 60_000;
        const jumpedUp = primary.balance
          ? primary.value > prev.value + 10 || (remainingPct === 100 && prev.remainingPct !== null && prev.remainingPct < 98)
          : primary.value < prev.value - 10;

        if (resetAdvanced || jumpedUp) {
          alertedLow.delete(stateKey);
          const event = {
            kind: 'local-refill',
            at: updatedAtMs,
            provider: provider.provider,
            providerLabel,
            account,
            windowKey: wKey,
            windowLabel: win.label || wKey,
            fromValue: prev.value,
            toValue: primary.value,
            unit: primary.unit,
            balance: primary.balance,
            resetAt: resetAtMs
          };
          liveRefills.unshift(event);
          if (liveRefills.length > 100) liveRefills.length = 100;
          events.push(event);
          if (notifyRefill) {
            const toText = primary.unit === 'pp' ? `${Math.round(remainingPct ?? primary.value)}%` : String(primary.value);
            notify({
              title: `${providerLabel} 额度已刷新`,
              body: `${win.label || wKey} 已恢复至 ${toText}`
            });
          }
        }

        if (remainingPct !== null) {
          if (remainingPct < threshold && !alertedLow.has(stateKey)) {
            alertedLow.add(stateKey);
            const lowEvent = {
              kind: 'low-quota',
              at: updatedAtMs,
              provider: provider.provider,
              providerLabel,
              account,
              windowKey: wKey,
              windowLabel: win.label || wKey,
              remainingPct,
              threshold
            };
            events.push(lowEvent);
            if (notifyLow) {
              notify({
                title: `${providerLabel} 低额度预警`,
                body: `${win.label || wKey} 仅剩 ${Math.round(remainingPct)}%（低于 ${threshold}%）`
              });
            }
          } else if (remainingPct >= Math.min(100, threshold + 5)) {
            alertedLow.delete(stateKey);
          }
        }
      }
    }
    return events;
  }

  function evaluateGlobalRadar(radar, prefs = {}) {
    const events = [];
    const notifyDrop = prefs.notifyOfficialDrop === true;
    for (const key of ['antigravity', 'codex']) {
      const section = radar?.[key];
      if (!section || section.status !== 'ok') continue;
      const latestId = section.latest?.id || section.lastResetAt;
      if (!latestId) continue;
      const prevId = seenOfficial.get(key);
      seenOfficial.set(key, latestId);
      if (!prevId || prevId === latestId) continue;
      const label = key === 'antigravity' ? 'Antigravity' : 'Codex';
      const summary = section.latest?.textZh || section.latest?.textOriginal || '官方发布了新的全局额度重置';
      const event = {
        kind: 'official-drop',
        at: now(),
        platform: key,
        id: latestId,
        summary
      };
      events.push(event);
      if (notifyDrop) {
        notify({
          title: `${label} 官方全局重置通知`,
          body: summary.slice(0, 120)
        });
      }
    }
    return events;
  }

  function getLiveRefills() {
    return liveRefills.slice();
  }

  return {
    evaluateLimits,
    evaluateGlobalRadar,
    getLiveRefills
  };
}

module.exports = {
  clampThreshold,
  createQuotaMonitorNotifier
};
