(() => {
  const STORAGE_KEY = 'tokenMonitor.fullPoolUsdHistory.v2';
  const LEGACY_STORAGE_KEY = 'tokenMonitor.fullPoolUsdHistory.v1';
  const MAX_POINTS_PER_SERIES = 120;
  const FIVE_HOURS_MS = 5 * 3600 * 1000;
  const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;
  const ONE_DAY_MS = 24 * 3600 * 1000;

  const PROVIDER_CLIENT_ALIASES = {
    codex: ['codex'],
    claude: ['claude', 'claude-code'],
    antigravity: ['antigravity', 'gemini', 'gemini-cli'],
    kimi: ['kimi'],
    cursor: ['cursor'],
    opencode: ['opencode'],
    droid: ['droid', 'factory'],
    factory: ['factory', 'droid'],
    minimax: ['minimax'],
    mimo: ['mimo'],
    workbuddy: ['workbuddy']
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatUsd(value) {
    if (!Number.isFinite(value) || value <= 0) return '—';
    if (value >= 100) return `$${Math.round(value)}`;
    if (value >= 10) return `$${value.toFixed(1).replace(/\.0$/, '')}`;
    return `$${value.toFixed(2).replace(/0$/, '').replace(/\.$/, '')}`;
  }

  function formatDeltaUsd(delta) {
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.05) return '';
    const arrow = delta > 0 ? '↑' : '↓';
    const abs = Math.abs(delta);
    const num = abs >= 10 ? Math.round(abs).toString() : abs.toFixed(1).replace(/\.0$/, '');
    return `${arrow}$${num}`;
  }

  function formatShortTime(ms) {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${mi}`;
  }

  function formatPct(pct) {
    if (!Number.isFinite(pct)) return '—';
    return `${pct >= 10 ? pct.toFixed(1).replace(/\.0$/, '') : pct.toFixed(1)}%`;
  }

  function localDateKey(ms) {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function startOfLocalDay(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function loadStore() {
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (_) {
      return {};
    }
  }

  function saveStore(store) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (_) {}
  }

  function isWeeklyWindow(win) {
    if (!win) return false;
    if (win.kind === 'weekly') return true;
    const text = `${win.key || ''} ${win.label || ''}`.toLowerCase();
    return /week|7d|7-day|周/.test(text);
  }

  function isFiveHourWindow(win) {
    if (!win) return false;
    if (win.kind === 'session') return true;
    const text = `${win.key || ''} ${win.label || ''}`.toLowerCase();
    return /5-?h|5\s*hour|session|5小时/.test(text);
  }

  function antigravityPoolForWindow(win) {
    const text = `${win?.group || ''} ${win?.pool || ''} ${win?.modelGroup || ''} ${win?.key || ''} ${win?.label || ''}`.toLowerCase();
    if (/claude|gpt|openai|sonnet|opus/.test(text)) return 'claude_gpt';
    if (/gemini/.test(text)) return 'gemini';
    return 'default';
  }

  function poolLabel(providerId, providerLabel, poolId) {
    if (providerId === 'antigravity') {
      if (poolId === 'gemini') return 'Gemini';
      if (poolId === 'claude_gpt') return 'Claude & GPT';
    }
    return providerLabel || providerId;
  }

  function poolsForProvider(providerId, providerLabel, entries) {
    if (providerId !== 'antigravity') {
      return [{ poolId: 'default', seriesKey: providerId, label: providerLabel || providerId }];
    }
    const found = new Set();
    for (const rec of (Array.isArray(entries) ? entries : [])) {
      for (const win of (Array.isArray(rec?.windows) ? rec.windows : [])) {
        const p = antigravityPoolForWindow(win);
        if (p !== 'default') found.add(p);
      }
    }
    if (found.size === 0) {
      return [{ poolId: 'default', seriesKey: providerId, label: providerLabel || providerId }];
    }
    const ordered = ['gemini', 'claude_gpt'].filter((id) => found.has(id));
    return ordered.map((poolId) => ({
      poolId,
      seriesKey: `${providerId}:${poolId}`,
      label: poolLabel(providerId, providerLabel, poolId)
    }));
  }

  function windowMatchesPool(providerId, win, poolId) {
    if (providerId !== 'antigravity' || poolId === 'default') return true;
    const p = antigravityPoolForWindow(win);
    return p === poolId || p === 'default';
  }

  function modelMatchesPool(providerId, poolId, modelName) {
    if (providerId !== 'antigravity' || poolId === 'default') return true;
    const name = String(modelName || '').toLowerCase();
    if (poolId === 'gemini') return /gemini/.test(name);
    if (poolId === 'claude_gpt') return /claude|gpt|sonnet|opus|haiku|o1|o3|o4/.test(name);
    return true;
  }

  function windowUsedPercent(win) {
    if (!win || typeof win !== 'object') return null;
    if (Number.isFinite(win.usedPercent)) return Math.max(0, Math.min(100, win.usedPercent));
    if (Number.isFinite(win.remainingPercent)) return Math.max(0, Math.min(100, 100 - win.remainingPercent));
    if (Number.isFinite(win.percent)) {
      return win.balance === false
        ? Math.max(0, Math.min(100, win.percent))
        : Math.max(0, Math.min(100, 100 - win.percent));
    }
    return null;
  }

  function historyPointUsedPercent(entry, pointValue) {
    if (!Number.isFinite(pointValue)) return null;
    if (entry.unit && entry.unit !== 'pp') return null;
    const remaining = entry.balance !== false ? pointValue : Math.max(0, 100 - pointValue);
    return Math.max(0, Math.min(100, 100 - remaining));
  }

  function parseResetMs(win) {
    if (!win) return null;
    const raw = win.resetAt ?? win.resetsAt ?? win.nextResetAt;
    if (Number.isFinite(raw)) return raw > 1e12 ? raw : raw * 1000;
    if (typeof raw === 'string' && raw) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  }

  function clientAliasesForProvider(providerId) {
    return PROVIDER_CLIENT_ALIASES[providerId] || [providerId];
  }

  function parseTs(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw > 1e12 ? raw : raw * 1000;
    if (typeof raw === 'string' && raw) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
  }

  function sessionPoolShare(session, providerId, poolId) {
    if (providerId !== 'antigravity' || poolId === 'default') return 1;
    const models = session?.models;
    if (models && typeof models === 'object') {
      let matched = 0;
      let total = 0;
      for (const [mName, val] of Object.entries(models)) {
        const tokens = typeof val === 'number' ? val : Number(val?.tokens ?? val?.totalTokens ?? 0);
        if (!Number.isFinite(tokens) || tokens <= 0) continue;
        total += tokens;
        if (modelMatchesPool(providerId, poolId, mName)) matched += tokens;
      }
      if (total > 0) return matched / total;
    }
    if (session?.latestModel) {
      return modelMatchesPool(providerId, poolId, session.latestModel) ? 1 : 0;
    }
    return 1;
  }

  function collectTodaySessions(stats, providerId, poolId) {
    const aliases = new Set(clientAliasesForProvider(providerId));
    const list = Array.isArray(stats?.periods?.today?.sessions) ? stats.periods.today.sessions : [];
    const out = [];
    for (const s of list) {
      if (!s || typeof s !== 'object') continue;
      const client = String(s.client || s.tool || '').toLowerCase();
      if (!aliases.has(client)) continue;
      const cost = Number(s.costUsd ?? s.cost ?? 0);
      if (!Number.isFinite(cost) || cost <= 0) continue;
      const share = sessionPoolShare(s, providerId, poolId);
      if (share <= 0) continue;
      const endTs = parseTs(s.lastUsedAt || s.updatedAt || s.timestamp || s.startedAt);
      const startTs = parseTs(s.startedAt) || endTs;
      if (endTs > 0) {
        out.push({ startTs: Math.min(startTs, endTs), endTs, cost: cost * share });
      }
    }
    return out;
  }

  function sumTodayPeriodCost(stats, providerId, poolId) {
    const today = stats?.periods?.today;
    if (!today) return 0;
    if (providerId === 'antigravity' && poolId !== 'default' && today.modelCosts && typeof today.modelCosts === 'object') {
      let modelSum = 0;
      for (const [modelName, rawCost] of Object.entries(today.modelCosts)) {
        const val = Number(rawCost || 0);
        if (Number.isFinite(val) && val > 0 && modelMatchesPool(providerId, poolId, modelName)) {
          modelSum += val;
        }
      }
      if (modelSum > 0) {
        // Never exceed antigravity's total clientCost when available.
        const clientCap = sumClientCostFromMap(today.clientCosts, providerId);
        return clientCap > 0 ? Math.min(modelSum, clientCap) : modelSum;
      }
    }
    return sumClientCostFromMap(today.clientCosts, providerId);
  }

  function sumClientCostFromMap(map, providerId) {
    if (!map || typeof map !== 'object') return 0;
    const aliases = clientAliasesForProvider(providerId);
    let total = 0;
    for (const alias of aliases) {
      const val = Number(map[alias] || 0);
      if (Number.isFinite(val) && val > 0) total += val;
    }
    return total;
  }

  function sumDayRowCost(dayRow, providerId, poolId) {
    if (!dayRow || typeof dayRow !== 'object') return 0;
    if (providerId === 'antigravity' && poolId !== 'default' && dayRow.models && typeof dayRow.models === 'object') {
      let mSum = 0;
      for (const [modelName, entry] of Object.entries(dayRow.models)) {
        const cost = Number(entry?.cost ?? entry?.costUsd ?? 0);
        if (Number.isFinite(cost) && cost > 0 && modelMatchesPool(providerId, poolId, modelName)) {
          mSum += cost;
        }
      }
      if (mSum > 0) {
        const clientCost = sumDayRowClientCost(dayRow, providerId);
        return clientCost > 0 ? Math.min(mSum, clientCost) : mSum;
      }
    }
    return sumDayRowClientCost(dayRow, providerId);
  }

  function sumDayRowClientCost(dayRow, providerId) {
    const clients = dayRow?.clients;
    if (!clients || typeof clients !== 'object') return 0;
    const aliases = clientAliasesForProvider(providerId);
    let total = 0;
    if (Array.isArray(clients)) {
      for (const c of clients) {
        if (aliases.includes(String(c?.client || c?.id || '').toLowerCase())) {
          const val = Number(c?.cost ?? c?.costUsd ?? 0);
          if (Number.isFinite(val) && val > 0) total += val;
        }
      }
    } else {
      for (const alias of aliases) {
        const entry = clients[alias];
        const val = typeof entry === 'number' ? entry : Number(entry?.cost ?? entry?.costUsd ?? 0);
        if (Number.isFinite(val) && val > 0) total += val;
      }
    }
    return total;
  }

  function buildDailyCostMap(stats, dashboardHistory, providerId, poolId) {
    const map = new Map();
    const sources = [stats?.historyPreview?.days, dashboardHistory?.days].filter(Boolean);
    for (const src of sources) {
      const rows = Array.isArray(src) ? src : Object.entries(src).map(([date, row]) => ({ date, ...row }));
      for (const row of rows) {
        const key = String(row?.date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
        const cost = sumDayRowCost(row, providerId, poolId);
        if (Number.isFinite(cost) && cost >= 0) map.set(key, cost);
      }
    }
    return map;
  }

  // Strictly compute spend inside [windowStartMs, endMs] — NEVER fall back to month.clientCosts!
  function estimateCycleCostUsd({ stats, dashboardHistory, providerId, poolId, windowStartMs, endMs }) {
    if (!Number.isFinite(windowStartMs) || !Number.isFinite(endMs) || endMs <= windowStartMs) return 0;
    const todayStartMs = startOfLocalDay(endMs);
    const todaySessions = collectTodaySessions(stats, providerId, poolId);

    // 1. Spend on the endMs day (today) inside [max(windowStartMs, todayStartMs), endMs]
    const todaySliceStart = Math.max(windowStartMs, todayStartMs);
    let todayCost = 0;
    if (todaySessions.length > 0) {
      for (const s of todaySessions) {
        if (s.endTs < todaySliceStart || s.startTs > endMs + 60_000) continue;
        const dur = Math.max(1, s.endTs - s.startTs);
        const overlapStart = Math.max(s.startTs, todaySliceStart);
        const overlapEnd = Math.min(s.endTs, endMs);
        const frac = s.endTs === s.startTs ? 1 : Math.max(0, Math.min(1, (overlapEnd - overlapStart) / dur));
        todayCost += s.cost * frac;
      }
    }
    if (todayCost <= 0 && Math.abs(Date.now() - endMs) < 20 * 60_000) {
      todayCost = sumTodayPeriodCost(stats, providerId, poolId);
    }

    // If the entire cycle started today (e.g. weekly reset 2h ago, or 5h cycle today), stop here!
    if (windowStartMs >= todayStartMs) {
      return todayCost;
    }

    // 2. Cycle started on an earlier day: sum daily archive costs for [startDay .. yesterday]
    const dailyMap = buildDailyCostMap(stats, dashboardHistory, providerId, poolId);
    let priorDaysCost = 0;
    const startDayMs = startOfLocalDay(windowStartMs);
    for (let dayMs = startDayMs; dayMs < todayStartMs; dayMs += ONE_DAY_MS) {
      const key = localDateKey(dayMs);
      const dayCost = dailyMap.get(key) || 0;
      if (dayCost <= 0) continue;
      if (dayMs === startDayMs) {
        const nextDayMs = dayMs + ONE_DAY_MS;
        const frac = Math.max(0, Math.min(1, (nextDayMs - windowStartMs) / ONE_DAY_MS));
        priorDaysCost += dayCost * frac;
      } else {
        priorDaysCost += dayCost;
      }
    }

    return priorDaysCost + todayCost;
  }

  function computeFullPoolFromCostAndUsed(costUsd, usedPct) {
    if (!Number.isFinite(costUsd) || costUsd <= 0) return null;
    if (!Number.isFinite(usedPct) || usedPct < 0.5) return null;
    const full = costUsd / (usedPct / 100);
    if (!Number.isFinite(full) || full <= 0 || full > 50_000) return null;
    return Math.round(full * 10) / 10;
  }

  function mergePoints(existing, incoming) {
    const all = [...(existing || []), ...(incoming || [])]
      .filter((p) => p && Number.isFinite(p.at) && (Number.isFinite(p.weeklyFullUsd) || Number.isFinite(p.fiveHourFullUsd)))
      .sort((a, b) => a.at - b.at);
    const deduped = [];
    for (const pt of all) {
      const prev = deduped[deduped.length - 1];
      if (!prev) {
        deduped.push(pt);
        continue;
      }
      const sameBucket = Math.abs(pt.at - prev.at) < 2 * 60_000;
      if (sameBucket) {
        deduped[deduped.length - 1] = {
          at: Math.max(prev.at, pt.at),
          weeklyFullUsd: Number.isFinite(pt.weeklyFullUsd) ? pt.weeklyFullUsd : prev.weeklyFullUsd,
          fiveHourFullUsd: Number.isFinite(pt.fiveHourFullUsd) ? pt.fiveHourFullUsd : prev.fiveHourFullUsd,
          weeklyUsedPct: Number.isFinite(pt.weeklyUsedPct) ? pt.weeklyUsedPct : prev.weeklyUsedPct,
          fiveHourUsedPct: Number.isFinite(pt.fiveHourUsedPct) ? pt.fiveHourUsedPct : prev.fiveHourUsedPct
        };
      } else {
        deduped.push(pt);
      }
    }
    return deduped.slice(-MAX_POINTS_PER_SERIES);
  }

  function createController({ container, getContext }) {
    let mode = 'both'; // 'both' | 'weekly' | '5h'
    let internalSelectionKey = '';
    let hoveredIndex = null;
    let historyCache = null;
    let historyFetchedAt = 0;
    let historyInFlight = false;
    let dashboardHistoryCache = null;
    let dashboardHistoryFetchedAt = 0;
    let dashboardHistoryInFlight = false;
    let lastRenderSignature = '';
    let currentSeries = [];

    function maybeFetchHistories() {
      const now = Date.now();
      if (!historyInFlight && typeof window.tokenMonitor?.getQuotaMonitorHistory === 'function' && (!historyCache || now - historyFetchedAt >= 60_000)) {
        historyInFlight = true;
        window.tokenMonitor.getQuotaMonitorHistory({ span: '7d' })
          .then((data) => {
            historyCache = data || null;
            historyFetchedAt = Date.now();
            historyInFlight = false;
            lastRenderSignature = '';
            render();
          })
          .catch(() => { historyInFlight = false; });
      }
      if (!dashboardHistoryInFlight && typeof window.tokenMonitor?.getDashboardHistory === 'function' && (!dashboardHistoryCache || now - dashboardHistoryFetchedAt >= 120_000)) {
        dashboardHistoryInFlight = true;
        window.tokenMonitor.getDashboardHistory()
          .then((data) => {
            dashboardHistoryCache = data || null;
            dashboardHistoryFetchedAt = Date.now();
            dashboardHistoryInFlight = false;
            lastRenderSignature = '';
            render();
          })
          .catch(() => { dashboardHistoryInFlight = false; });
      }
    }

    function deriveBackfillPoints(providerId, poolId, stats) {
      const windows = (historyCache?.windows || []).filter((w) => w && w.provider === providerId && windowMatchesPool(providerId, w.window || w, poolId));
      if (!windows.length) return [];
      const weeklyEntry = windows.find((w) => isWeeklyWindow(w.window || w));
      const fiveEntry = windows.find((w) => isFiveHourWindow(w.window || w));
      if (!weeklyEntry && !fiveEntry) return [];

      const now = Date.now();
      const weeklyReset = parseResetMs(weeklyEntry?.window);
      const fiveReset = parseResetMs(fiveEntry?.window);

      const weeklyPts = (weeklyEntry?.points || [])
        .map((p) => ({ at: p.at, usedPct: historyPointUsedPercent(weeklyEntry, p.value) }))
        .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.usedPct) && p.usedPct >= 0.5);
      const fivePts = (fiveEntry?.points || [])
        .map((p) => ({ at: p.at, usedPct: historyPointUsedPercent(fiveEntry, p.value) }))
        .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.usedPct) && p.usedPct >= 0.5);

      const buckets = new Map();
      const bucketOf = (at) => Math.round(at / (10 * 60_000)) * (10 * 60_000);
      for (const p of weeklyPts) {
        const b = bucketOf(p.at);
        const row = buckets.get(b) || { at: p.at };
        row.at = Math.max(row.at, p.at);
        row.weeklyUsedPct = p.usedPct;
        buckets.set(b, row);
      }
      for (const p of fivePts) {
        const b = bucketOf(p.at);
        const row = buckets.get(b) || { at: p.at };
        row.at = Math.max(row.at, p.at);
        row.fiveHourUsedPct = p.usedPct;
        buckets.set(b, row);
      }

      const derived = [];
      for (const row of buckets.values()) {
        const ts = Math.min(row.at, now);
        // Only backfill points from the current cycle if resetAt is known, so prior-cycle resets don't distort spend.
        let weeklyFullUsd = null;
        if (Number.isFinite(row.weeklyUsedPct)) {
          const weeklyStart = weeklyReset && ts <= weeklyReset && ts >= weeklyReset - SEVEN_DAYS_MS
            ? weeklyReset - SEVEN_DAYS_MS
            : ts - SEVEN_DAYS_MS;
          const cost = estimateCycleCostUsd({ stats, dashboardHistory: dashboardHistoryCache, providerId, poolId, windowStartMs: weeklyStart, endMs: ts });
          weeklyFullUsd = computeFullPoolFromCostAndUsed(cost, row.weeklyUsedPct);
        }
        let fiveHourFullUsd = null;
        if (Number.isFinite(row.fiveHourUsedPct)) {
          const fiveStart = fiveReset && ts <= fiveReset && ts >= fiveReset - FIVE_HOURS_MS
            ? fiveReset - FIVE_HOURS_MS
            : ts - FIVE_HOURS_MS;
          const cost = estimateCycleCostUsd({ stats, dashboardHistory: dashboardHistoryCache, providerId, poolId, windowStartMs: fiveStart, endMs: ts });
          fiveHourFullUsd = computeFullPoolFromCostAndUsed(cost, row.fiveHourUsedPct);
        }
        if (Number.isFinite(weeklyFullUsd) || Number.isFinite(fiveHourFullUsd)) {
          derived.push({
            at: ts,
            weeklyFullUsd,
            fiveHourFullUsd,
            weeklyUsedPct: Number.isFinite(row.weeklyUsedPct) ? row.weeklyUsedPct : null,
            fiveHourUsedPct: Number.isFinite(row.fiveHourUsedPct) ? row.fiveHourUsedPct : null
          });
        }
      }
      return derived;
    }

    function sampleLivePoint(providerId, poolId, entries, stats) {
      const record = (Array.isArray(entries) ? entries : []).find((e) => e && Array.isArray(e.windows) && e.windows.length > 0);
      if (!record) return null;
      const poolWindows = record.windows.filter((w) => windowMatchesPool(providerId, w, poolId));
      const weeklyWin = poolWindows.find(isWeeklyWindow);
      const fiveWin = poolWindows.find(isFiveHourWindow);
      const now = Date.now();

      const weeklyUsedPct = windowUsedPercent(weeklyWin);
      const fiveHourUsedPct = windowUsedPercent(fiveWin);

      let weeklyFullUsd = null;
      if (Number.isFinite(weeklyUsedPct) && weeklyUsedPct >= 0.5) {
        const resetMs = parseResetMs(weeklyWin);
        const startMs = resetMs ? resetMs - SEVEN_DAYS_MS : now - SEVEN_DAYS_MS;
        const cost = estimateCycleCostUsd({ stats, dashboardHistory: dashboardHistoryCache, providerId, poolId, windowStartMs: startMs, endMs: now });
        weeklyFullUsd = computeFullPoolFromCostAndUsed(cost, weeklyUsedPct);
      }

      let fiveHourFullUsd = null;
      if (Number.isFinite(fiveHourUsedPct) && fiveHourUsedPct >= 0.5) {
        const resetMs = parseResetMs(fiveWin);
        const startMs = resetMs ? resetMs - FIVE_HOURS_MS : now - FIVE_HOURS_MS;
        const cost = estimateCycleCostUsd({ stats, dashboardHistory: dashboardHistoryCache, providerId, poolId, windowStartMs: startMs, endMs: now });
        fiveHourFullUsd = computeFullPoolFromCostAndUsed(cost, fiveHourUsedPct);
      }

      if (!Number.isFinite(weeklyFullUsd) && !Number.isFinite(fiveHourFullUsd)) return null;
      return {
        at: now,
        weeklyFullUsd,
        fiveHourFullUsd,
        weeklyUsedPct,
        fiveHourUsedPct
      };
    }

    function buildSeriesForTarget(target, entries, stats, store) {
      const stored = Array.isArray(store[target.seriesKey]) ? store[target.seriesKey] : [];
      const backfilled = deriveBackfillPoints(target.providerId, target.poolId, stats);
      const live = sampleLivePoint(target.providerId, target.poolId, entries, stats);
      const merged = mergePoints(stored, [...backfilled, ...(live ? [live] : [])]);
      if (merged.length !== stored.length || (merged.length > 0 && stored.length > 0 && merged[merged.length - 1].at !== stored[stored.length - 1].at)) {
        store[target.seriesKey] = merged;
        saveStore(store);
      }
      return merged;
    }

    function renderCalloutHtml(series, index) {
      if (!series.length) return '';
      const idx = Number.isInteger(index) && index >= 0 && index < series.length ? index : series.length - 1;
      const pt = series[idx];
      const prev = idx > 0 ? series[idx - 1] : null;
      const tag = idx === series.length - 1 ? '最新' : '历史';
      const parts = [`${tag} · ${formatShortTime(pt.at)}`];
      if (Number.isFinite(pt.weeklyFullUsd)) {
        const diff = prev && Number.isFinite(prev.weeklyFullUsd) ? pt.weeklyFullUsd - prev.weeklyFullUsd : null;
        const diffText = formatDeltaUsd(diff);
        parts.push(`周限约 ${formatUsd(pt.weeklyFullUsd)}${diffText ? ` (${diffText})` : ''}`);
      }
      if (Number.isFinite(pt.fiveHourFullUsd)) {
        parts.push(`5h 约 ${formatUsd(pt.fiveHourFullUsd)}`);
      }
      if (Number.isFinite(pt.weeklyUsedPct)) {
        parts.push(`周已用 ${formatPct(pt.weeklyUsedPct)}`);
      } else if (Number.isFinite(pt.fiveHourUsedPct)) {
        parts.push(`5h 已用 ${formatPct(pt.fiveHourUsedPct)}`);
      }
      return escapeHtml(parts.join(' · '));
    }

    function renderSvgChart(series) {
      const showWeekly = mode === 'both' || mode === 'weekly';
      const showFive = mode === 'both' || mode === '5h';

      const values = [];
      for (const p of series) {
        if (showWeekly && Number.isFinite(p.weeklyFullUsd)) values.push(p.weeklyFullUsd);
        if (showFive && Number.isFinite(p.fiveHourFullUsd)) values.push(p.fiveHourFullUsd);
      }
      if (!values.length) {
        return `<div class="fph-empty-chart">当前所选维度暂无足够采样点</div>`;
      }

      const rawMin = Math.min(...values);
      const rawMax = Math.max(...values);
      const span = Math.max(rawMax - rawMin, rawMax * 0.25, 10);
      const yMin = Math.max(0, Math.floor((rawMin - span * 0.18) / 5) * 5);
      const yMax = Math.ceil((rawMax + span * 0.16) / 5) * 5;
      const yRange = Math.max(1, yMax - yMin);

      const W = 720;
      const H = 216;
      const padL = 52;
      const padR = 18;
      const padT = 14;
      const padB = 30;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      const xFor = (i) => (series.length === 1 ? padL + plotW * 0.5 : padL + (i / (series.length - 1)) * plotW);
      const yFor = (v) => padT + plotH - ((v - yMin) / yRange) * plotH;

      const gridLines = [];
      for (let step = 0; step <= 4; step += 1) {
        const ratio = step / 4;
        const val = yMin + (1 - ratio) * yRange;
        const y = padT + ratio * plotH;
        const labelText = val > 0 ? formatUsd(val) : '$0';
        gridLines.push(`
          <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="fph-grid-line" />
          <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="fph-axis-label">${escapeHtml(labelText)}</text>
        `);
      }

      const buildLineAndArea = (getter, lineClass, areaId) => {
        const pts = [];
        for (let i = 0; i < series.length; i += 1) {
          const val = getter(series[i]);
          if (Number.isFinite(val)) pts.push({ i, x: xFor(i), y: yFor(val), val });
        }
        if (!pts.length) return { area: '', line: '', dots: '' };
        const dLine = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
        const baselineY = padT + plotH;
        const dArea = pts.length >= 2
          ? `${dLine} L ${pts[pts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
          : '';
        const dots = pts.map((p, idx) => {
          const isLatest = idx === pts.length - 1;
          const isHovered = hoveredIndex === p.i;
          const r = isHovered ? 5.2 : isLatest ? 4.8 : 3.4;
          return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" class="fph-dot ${lineClass}${isLatest || isHovered ? ' is-solid' : ''}" data-fph-idx="${p.i}" />`;
        }).join('');
        return {
          area: dArea ? `<path d="${dArea}" fill="url(#${areaId})" />` : '',
          line: pts.length >= 2 ? `<path d="${dLine}" class="fph-line ${lineClass}" fill="none" />` : '',
          dots
        };
      };

      const weeklySvg = showWeekly ? buildLineAndArea((p) => p.weeklyFullUsd, 'is-weekly', 'fphWeeklyGrad') : { area: '', line: '', dots: '' };
      const fiveSvg = showFive ? buildLineAndArea((p) => p.fiveHourFullUsd, 'is-five', 'fphFiveGrad') : { area: '', line: '', dots: '' };

      const tickIndices = series.length <= 4
        ? series.map((_, i) => i)
        : [0, Math.round((series.length - 1) / 3), Math.round(((series.length - 1) * 2) / 3), series.length - 1];
      const uniqueTicks = [...new Set(tickIndices)];
      const xLabels = uniqueTicks.map((i) => {
        const anchor = i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle';
        return `<text x="${xFor(i).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" class="fph-axis-label">${escapeHtml(formatShortTime(series[i].at))}</text>`;
      }).join('');

      const hitTargets = series.map((_, i) => {
        const x = xFor(i);
        const colW = series.length > 1 ? Math.max(16, plotW / series.length) : plotW;
        return `<rect x="${(x - colW / 2).toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${plotH}" fill="transparent" class="fph-hit" data-fph-idx="${i}" />`;
      }).join('');

      return `
        <svg class="fph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="满池美元估算折线图">
          <defs>
            <linearGradient id="fphWeeklyGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#c45d3b" stop-opacity="0.22" />
              <stop offset="100%" stop-color="#c45d3b" stop-opacity="0.01" />
            </linearGradient>
            <linearGradient id="fphFiveGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#1f9d63" stop-opacity="0.18" />
              <stop offset="100%" stop-color="#1f9d63" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          ${gridLines.join('')}
          ${weeklySvg.area}
          ${fiveSvg.area}
          ${weeklySvg.line}
          ${fiveSvg.line}
          ${weeklySvg.dots}
          ${fiveSvg.dots}
          ${xLabels}
          ${hitTargets}
        </svg>
      `;
    }

    function render() {
      if (!container) return;
      const ctx = getContext();
      if (!ctx || !ctx.visible || !ctx.orderedProviders.length) {
        container.classList.add('hidden');
        return;
      }
      container.classList.remove('hidden');
      maybeFetchHistories();

      const store = loadStore();
      const visibleProviders = ctx.activeFilter && ctx.activeFilter !== 'all'
        ? ctx.orderedProviders.filter((p) => p.id === ctx.activeFilter)
        : ctx.orderedProviders;

      const targets = [];
      for (const p of visibleProviders) {
        const entries = ctx.visibleProviderEntries.get(p.id) || [];
        for (const pool of poolsForProvider(p.id, p.label, entries)) {
          targets.push({
            providerId: p.id,
            providerLabel: p.label,
            poolId: pool.poolId,
            seriesKey: pool.seriesKey,
            label: pool.label,
            entries
          });
        }
      }
      if (!targets.length) {
        container.classList.add('hidden');
        return;
      }

      const seriesByKey = new Map();
      for (const target of targets) {
        seriesByKey.set(target.seriesKey, buildSeriesForTarget(target, target.entries, ctx.stats, store));
      }

      const activeTarget = targets.find((t) => t.seriesKey === internalSelectionKey)
        || targets.find((t) => (seriesByKey.get(t.seriesKey) || []).length > 0)
        || targets[0];
      internalSelectionKey = activeTarget.seriesKey;

      const series = seriesByKey.get(activeTarget.seriesKey) || [];
      currentSeries = series;

      const sig = JSON.stringify({
        targetKey: activeTarget.seriesKey,
        activeFilter: ctx.activeFilter,
        mode,
        counts: targets.map((t) => [t.seriesKey, (seriesByKey.get(t.seriesKey) || []).length]),
        last: series.length ? series[series.length - 1] : null,
        first: series.length ? series[0] : null
      });
      if (sig === lastRenderSignature && container.children.length > 0) return;
      lastRenderSignature = sig;
      hoveredIndex = null;

      const weeklyPoints = series.filter((p) => Number.isFinite(p.weeklyFullUsd));
      const fivePoints = series.filter((p) => Number.isFinite(p.fiveHourFullUsd));
      const latestWeekly = weeklyPoints.length ? weeklyPoints[weeklyPoints.length - 1].weeklyFullUsd : null;
      const earliestWeekly = weeklyPoints.length >= 2 ? weeklyPoints[0].weeklyFullUsd : null;
      const weeklyDelta = Number.isFinite(latestWeekly) && Number.isFinite(earliestWeekly) ? latestWeekly - earliestWeekly : null;

      const latestFive = fivePoints.length ? fivePoints[fivePoints.length - 1].fiveHourFullUsd : null;
      const earliestFive = fivePoints.length >= 2 ? fivePoints[0].fiveHourFullUsd : null;
      const fiveDelta = Number.isFinite(latestFive) && Number.isFinite(earliestFive) ? latestFive - earliestFive : null;

      const rangePoints = mode === '5h' ? fivePoints.map((p) => p.fiveHourFullUsd) : weeklyPoints.map((p) => p.weeklyFullUsd);
      const rangeTitle = mode === '5h' ? '5h 波动区间' : '周限波动区间';
      const rangeText = rangePoints.length
        ? `${formatUsd(Math.min(...rangePoints))} ~ ${formatUsd(Math.max(...rangePoints))}`
        : '—';

      const deltaClass = (d) => (!Number.isFinite(d) || Math.abs(d) < 0.05 ? '' : d > 0 ? ' is-up' : ' is-down');

      const showInternalTabs = targets.length > 1;
      const providerPillsHtml = showInternalTabs
        ? `<div class="fph-provider-pills" role="tablist" aria-label="满池历史池切换">${targets.map((t) => {
          const count = (seriesByKey.get(t.seriesKey) || []).length;
          const active = t.seriesKey === activeTarget.seriesKey;
          return `<button type="button" role="tab" class="fph-pill${active ? ' is-active' : ''}" aria-selected="${active}" data-fph-target="${escapeHtml(t.seriesKey)}">${escapeHtml(t.label)} (${count})</button>`;
        }).join('')}</div>`
        : '';

      const chartBodyHtml = series.length > 0
        ? `
          <div class="fph-callout" data-fph-callout>${renderCalloutHtml(series, series.length - 1)}</div>
          <div class="fph-svg-wrap">${renderSvgChart(series)}</div>
        `
        : `
          <div class="fph-empty-state">
            <div class="fph-empty-title">暂无 ${escapeHtml(activeTarget.label)} 满池估算记录</div>
            <div class="fph-empty-note">当该池产生实际用量且已用占比 ≥ 0.5% 时，将自动按「本周期实测美元 ÷ 已用占比」持续记录并绘制满池美元走势。</div>
          </div>
        `;

      container.innerHTML = `
        <div class="fph-card">
          <div class="fph-head">
            <div class="fph-title-group">
              <h3 class="fph-title">满池美元估算历史</h3>
              <p class="fph-subtitle">按已用占比与实测费用反推的 100% 满池等值美元走势</p>
            </div>
            <div class="fph-mode-group" role="group" aria-label="折线维度">
              <button type="button" class="fph-mode-btn${mode === 'both' ? ' is-active' : ''}" data-fph-mode="both">双线对比</button>
              <button type="button" class="fph-mode-btn${mode === 'weekly' ? ' is-active' : ''}" data-fph-mode="weekly">仅周限</button>
              <button type="button" class="fph-mode-btn${mode === '5h' ? ' is-active' : ''}" data-fph-mode="5h">仅 5h</button>
            </div>
          </div>
          ${providerPillsHtml}
          <div class="fph-kpi-grid">
            <div class="fph-kpi">
              <span class="fph-kpi-label">当前周限满池</span>
              <strong class="fph-kpi-value">${Number.isFinite(latestWeekly) ? `≈ ${escapeHtml(formatUsd(latestWeekly))}` : '待采样'}</strong>
              <span class="fph-kpi-sub${deltaClass(weeklyDelta)}">${formatDeltaUsd(weeklyDelta) ? `较最早 ${escapeHtml(formatDeltaUsd(weeklyDelta))}` : (weeklyPoints.length ? `共 ${weeklyPoints.length} 条记录` : '等待周限用量')}</span>
            </div>
            <div class="fph-kpi">
              <span class="fph-kpi-label">当前 5h 满池</span>
              <strong class="fph-kpi-value">${Number.isFinite(latestFive) ? `≈ ${escapeHtml(formatUsd(latestFive))}` : '待采样'}</strong>
              <span class="fph-kpi-sub${deltaClass(fiveDelta)}">${formatDeltaUsd(fiveDelta) ? `较最早 ${escapeHtml(formatDeltaUsd(fiveDelta))}` : (fivePoints.length ? `共 ${fivePoints.length} 条记录` : '等待 5h 用量')}</span>
            </div>
            <div class="fph-kpi">
              <span class="fph-kpi-label">${escapeHtml(rangeTitle)}</span>
              <strong class="fph-kpi-value">${escapeHtml(rangeText)}</strong>
              <span class="fph-kpi-sub">共 ${series.length} 条记录</span>
            </div>
          </div>
          <div class="fph-chart-card">
            <div class="fph-chart-head">
              <span class="fph-chart-title">${escapeHtml(activeTarget.label)} 满池美元折线图</span>
              <span class="fph-legend">
                <span class="fph-legend-item"><i class="fph-swatch is-weekly"></i>周限满池</span>
                <span class="fph-legend-item"><i class="fph-swatch is-five"></i>5h 满池</span>
              </span>
            </div>
            ${chartBodyHtml}
          </div>
        </div>
      `;
    }

    container?.addEventListener('click', (event) => {
      const modeBtn = event.target.closest('button[data-fph-mode]');
      if (modeBtn) {
        const nextMode = modeBtn.dataset.fphMode;
        if (nextMode && nextMode !== mode) {
          mode = nextMode;
          lastRenderSignature = '';
          render();
        }
        return;
      }
      const targetBtn = event.target.closest('button[data-fph-target]');
      if (targetBtn) {
        const nextKey = targetBtn.dataset.fphTarget;
        if (nextKey && nextKey !== internalSelectionKey) {
          internalSelectionKey = nextKey;
          lastRenderSignature = '';
          render();
        }
      }
    });

    container?.addEventListener('mousemove', (event) => {
      const target = event.target.closest('[data-fph-idx]');
      if (!target || !currentSeries.length) return;
      const idx = Number(target.dataset.fphIdx);
      if (!Number.isInteger(idx) || idx === hoveredIndex) return;
      hoveredIndex = idx;
      const callout = container.querySelector('[data-fph-callout]');
      if (callout) callout.innerHTML = renderCalloutHtml(currentSeries, idx);
    });

    container?.addEventListener('mouseleave', () => {
      if (hoveredIndex === null || !currentSeries.length) return;
      hoveredIndex = null;
      const callout = container.querySelector('[data-fph-callout]');
      if (callout) callout.innerHTML = renderCalloutHtml(currentSeries, currentSeries.length - 1);
    });

    function hide() {
      container?.classList.add('hidden');
    }

    return { render, hide };
  }

  window.TokenMonitorLimitsFullPoolHistory = { createController };
})();
