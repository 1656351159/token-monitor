(function initQuotaMonitorViews(global) {
  'use strict';

  const PRIMARY_SPANS = [
    { id: '5h', label: '5小时' },
    { id: '7d', label: '7天' }
  ];
  const EXTRA_SPANS = [
    { id: '1h', label: '1小时' },
    { id: '24h', label: '24小时' },
    { id: '30d', label: '30天' }
  ];

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, '0');
  }

  function formatDateTime(ms) {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatTimeShort(ms) {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatDurationCompact(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '0m';
    const totalSec = Math.floor(ms / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    if (days > 0) return `${days}天 ${hours}小时`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${Math.max(1, mins)}m`;
  }

  function formatCountdownSeconds(ms) {
    if (!Number.isFinite(ms)) return '—';
    if (ms <= 0) return '即将刷新';
    const totalSec = Math.floor(ms / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (days > 0) return `${days}天 ${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
    return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
  }

  function formatElapsedSince(isoOrMs, nowMs) {
    const t = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
    if (!Number.isFinite(t)) return '暂无记录';
    const diff = Math.max(0, nowMs - t);
    return formatDurationCompact(diff);
  }

  function toRemainingValue(entry, pointValue) {
    if (!Number.isFinite(pointValue)) return null;
    if (entry.unit === 'pp') {
      return entry.balance !== false ? pointValue : Math.max(0, 100 - pointValue);
    }
    return pointValue;
  }

  function formatQuotaValue(entry, value) {
    if (!Number.isFinite(value)) return '—';
    if (entry.unit === 'pp') return `${Math.round(value)}%`;
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }

  function computeRunway(entry, nowMs) {
    const pts = (entry.points || [])
      .map((p) => ({ at: p.at, v: toRemainingValue(entry, p.value), reset: p.reset }))
      .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.v));
    if (!pts.length) return { text: '暂无采样', depleting: false };
    const latest = pts[pts.length - 1];
    if (latest.v <= 0) return { text: '已耗尽，等待刷新', depleting: true, exhausted: true };

    const lookbackStart = nowMs - 60 * 60 * 1000;
    const recent = pts.filter((p) => p.at >= lookbackStart);
    const sample = recent.length >= 2 ? recent : pts.slice(-2);
    if (sample.length < 2) return { text: '当前无消耗', depleting: false };

    // Use the earliest point in the recent window from the same cycle (no refill jump).
    let anchor = sample[0];
    for (let i = sample.length - 1; i > 0; i -= 1) {
      if (sample[i].v > sample[i - 1].v + 2) {
        anchor = sample[i];
        break;
      }
    }
    const elapsedMs = latest.at - anchor.at;
    const consumed = anchor.v - latest.v;
    if (elapsedMs < 60_000 || consumed <= 0.05) {
      return { text: '当前无消耗', depleting: false };
    }
    const ratePerMs = consumed / elapsedMs;
    const msLeft = latest.v / ratePerMs;
    if (!Number.isFinite(msLeft) || msLeft > 30 * 24 * 3600 * 1000) {
      return { text: '当前消耗极低', depleting: false };
    }
    return {
      text: `按当前速度约 ${formatDurationCompact(msLeft)} 耗尽`,
      depleting: true,
      msLeft
    };
  }

  function buildTrendSvg(entry, fromMs, nowMs, { featured = false } = {}) {
    const width = featured ? 920 : 560;
    const height = featured ? 228 : 186;
    const padL = 40;
    const padR = 12;
    const padT = 14;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const rawPts = (entry.points || [])
      .map((p) => ({
        at: p.at,
        v: toRemainingValue(entry, p.value),
        gapAfter: Boolean(p.breakAfter),
        interval: Number(p.interval) || 60_000
      }))
      .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.v));

    if (!rawPts.length) {
      return `<div class="qm-chart-empty">当前时间范围暂无历史采样点</div>`;
    }

    const spanStart = Math.min(fromMs, rawPts[0].at);
    const spanEnd = Math.max(nowMs, rawPts[rawPts.length - 1].at, spanStart + 60_000);
    const maxVal = entry.unit === 'pp'
      ? 100
      : Math.max(1, ...rawPts.map((p) => p.v));

    const xOf = (at) => padL + ((at - spanStart) / (spanEnd - spanStart)) * plotW;
    const yOf = (v) => padT + (1 - Math.max(0, Math.min(maxVal, v)) / maxVal) * plotH;

    // Split contiguous segments; draw dashed bridge across disconnect gaps.
    const segments = [];
    const gapBridges = [];
    let current = [rawPts[0]];
    for (let i = 1; i < rawPts.length; i += 1) {
      const prev = rawPts[i - 1];
      const curr = rawPts[i];
      const threshold = Math.max(prev.interval, curr.interval, 60_000) * 4;
      const isGap = prev.gapAfter || (curr.at - prev.at) > Math.max(threshold, 20 * 60_000);
      if (isGap) {
        segments.push(current);
        gapBridges.push([prev, curr]);
        current = [curr];
      } else {
        current.push(curr);
      }
    }
    segments.push(current);

    const gradId = `qmGrad_${Math.random().toString(36).slice(2, 9)}`;
    const solidPaths = [];
    const areaPaths = [];
    for (const seg of segments) {
      if (seg.length === 1) {
        const cx = xOf(seg[0].at).toFixed(1);
        const cy = yOf(seg[0].v).toFixed(1);
        solidPaths.push(`<circle cx="${cx}" cy="${cy}" r="3.2" class="qm-chart-dot" />`);
        continue;
      }
      const lineD = seg.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.at).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(' ');
      const firstXNum = xOf(seg[0].at);
      const lastXNum = xOf(seg[seg.length - 1].at);
      const baseY = (padT + plotH).toFixed(1);
      if (lastXNum - firstXNum >= 2.5) {
        const areaD = `${lineD} L${lastXNum.toFixed(1)},${baseY} L${firstXNum.toFixed(1)},${baseY} Z`;
        areaPaths.push(`<path d="${areaD}" fill="url(#${gradId})" />`);
      }
      solidPaths.push(`<path d="${lineD}" class="qm-chart-line" />`);
    }

    const dashedPaths = gapBridges.map(([a, b]) => (
      `<line x1="${xOf(a.at).toFixed(1)}" y1="${yOf(a.v).toFixed(1)}" x2="${xOf(b.at).toFixed(1)}" y2="${yOf(b.v).toFixed(1)}" class="qm-chart-gap" />`
    ));

    const lastPt = rawPts[rawPts.length - 1];
    const lastDot = `<circle cx="${xOf(lastPt.at).toFixed(1)}" cy="${yOf(lastPt.v).toFixed(1)}" r="4.2" class="qm-chart-dot-latest" />`;
    const yMid = (padT + plotH / 2).toFixed(1);
    const yBot = (padT + plotH).toFixed(1);
    const midLabel = entry.unit === 'pp' ? '50%' : Math.round(maxVal / 2);
    const topLabel = entry.unit === 'pp' ? '100%' : Math.round(maxVal);

    return `
      <svg class="qm-chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.22" />
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        <line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" class="qm-chart-grid" />
        <line x1="${padL}" y1="${yMid}" x2="${width - padR}" y2="${yMid}" class="qm-chart-grid" />
        <line x1="${padL}" y1="${yBot}" x2="${width - padR}" y2="${yBot}" class="qm-chart-grid" />
        <text x="2" y="${padT + 4}" class="qm-chart-axis">${topLabel}</text>
        <text x="2" y="${Number(yMid) + 4}" class="qm-chart-axis">${midLabel}</text>
        <text x="2" y="${Number(yBot) + 4}" class="qm-chart-axis">0</text>
        ${areaPaths.join('')}
        ${dashedPaths.join('')}
        ${solidPaths.join('')}
        ${lastDot}
        <text x="${padL}" y="${height - 5}" class="qm-chart-axis">${escapeHtml(formatDateTime(spanStart))}</text>
        <text x="${width - padR}" y="${height - 5}" text-anchor="end" class="qm-chart-axis">${escapeHtml(formatDateTime(spanEnd))}</text>
      </svg>
    `;
  }

  function isWeeklyLockedForAntigravity(groupWindows, targetLabel) {
    const label = String(targetLabel || '').toLowerCase();
    const isGemini = label.includes('gemini');
    const isClaude = label.includes('claude') || label.includes('gpt');
    const weekly = groupWindows.find((w) => {
      const wl = String(w.window?.label || w.key || '').toLowerCase();
      if (!wl.includes('week')) return false;
      if (isGemini) return wl.includes('gemini');
      if (isClaude) return wl.includes('claude') || wl.includes('gpt');
      return false;
    });
    if (!weekly) return false;
    const latest = weekly.points?.length ? weekly.points[weekly.points.length - 1] : null;
    const val = latest ? toRemainingValue(weekly, latest.value) : null;
    return val !== null && val <= 0;
  }

  function createQuotaMonitorController({
    trendsRoot,
    refreshRoot,
    getSettings,
    saveSettings
  }) {
    const state = {
      span: '7d',
      historyData: null,
      radarData: null,
      radarPlatform: 'antigravity',
      historyTab: 'official',
      loadingHistory: false,
      loadingRadar: false,
      activePage: null
    };

    let countdownTimer = null;

    function startCountdownTicker() {
      if (countdownTimer) return;
      countdownTimer = setInterval(() => {
        if (state.activePage !== 'refresh-monitor' || !refreshRoot) return;
        const nowMs = Date.now();
        refreshRoot.querySelectorAll('[data-reset-ms]').forEach((el) => {
          const resetMs = Number(el.dataset.resetMs);
          if (Number.isFinite(resetMs)) {
            el.textContent = formatCountdownSeconds(resetMs - nowMs);
          }
        });
      }, 1000);
    }

    function stopCountdownTicker() {
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
    }

    async function loadHistory({ span = state.span } = {}) {
      state.span = span;
      if (typeof global.tokenMonitor?.getQuotaMonitorHistory !== 'function') return;
      state.loadingHistory = true;
      try {
        state.historyData = await global.tokenMonitor.getQuotaMonitorHistory({ span: state.span });
      } catch (_) {} finally {
        state.loadingHistory = false;
      }
      if (state.activePage === 'quota-trends') renderQuotaTrends();
      if (state.activePage === 'refresh-monitor') renderRefreshMonitor();
    }

    async function loadRadar({ force = false } = {}) {
      if (typeof global.tokenMonitor?.getGlobalResetRadar !== 'function') return;
      state.loadingRadar = true;
      try {
        state.radarData = await global.tokenMonitor.getGlobalResetRadar({ force });
      } catch (_) {} finally {
        state.loadingRadar = false;
      }
      if (state.activePage === 'refresh-monitor') renderRefreshMonitor();
    }

    function activeProvidersMap() {
      const map = new Map();
      for (const p of state.historyData?.providers || []) {
        map.set(`${p.provider}|${p.accountDisplayName || p.accountEmail || p.accountName || p.accountLabel || ''}`, p);
      }
      return map;
    }

    function groupVisibleWindows() {
      const allWindows = state.historyData?.windows || [];
      const providers = state.historyData?.providers || [];
      const okProviderIds = new Set(
        providers
          .filter((p) => p && (p.status === 'ok' || (Array.isArray(p.windows) && p.windows.length > 0)))
          .map((p) => p.provider)
      );
      const filtered = allWindows.filter(
        (w) => w.provider !== 'workbuddy' && (okProviderIds.has(w.provider) || (w.points && w.points.length > 0))
      );
      const groups = new Map();
      for (const entry of filtered) {
        const gKey = `${entry.provider}|${entry.account || ''}`;
        if (!groups.has(gKey)) {
          groups.set(gKey, {
            provider: entry.provider,
            providerLabel: entry.providerLabel || entry.provider,
            account: entry.account || '',
            windows: []
          });
        }
        groups.get(gKey).windows.push(entry);
      }
      const list = Array.from(groups.values());
      list.sort((a, b) => {
        if (a.provider === 'antigravity' && b.provider !== 'antigravity') return -1;
        if (b.provider === 'antigravity' && a.provider !== 'antigravity') return 1;
        return a.providerLabel.localeCompare(b.providerLabel);
      });
      return list;
    }

    function buildDeltaLedger(groups) {
      const rows = [];
      for (const g of groups) {
        for (const entry of g.windows) {
          const pts = (entry.points || [])
            .map((p) => ({ at: p.at, v: toRemainingValue(entry, p.value) }))
            .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.v));
          for (let i = 0; i < pts.length; i += 1) {
            const curr = pts[i];
            const prev = i > 0 ? pts[i - 1] : null;
            const delta = prev ? curr.v - prev.v : null;
            rows.push({
              at: curr.at,
              providerLabel: g.providerLabel,
              windowLabel: entry.window?.label || entry.key,
              valueText: formatQuotaValue(entry, curr.v),
              delta,
              unit: entry.unit
            });
          }
        }
      }
      rows.sort((a, b) => b.at - a.at);
      return rows.slice(0, 60);
    }

    function renderPoolCard(entry, groupWindows, providerObj, fromMs, nowMs, isHero, isFeatured = false) {
      const pts = entry.points || [];
      const latestPt = pts.length ? pts[pts.length - 1] : null;
      const latestVal = latestPt ? toRemainingValue(entry, latestPt.value) : null;
      const valueText = latestVal !== null ? formatQuotaValue(entry, latestVal) : '—';
      const runway = computeRunway(entry, nowMs);
      const resetMs = Number.isFinite(Date.parse(entry.window?.resetsAt))
        ? Date.parse(entry.window.resetsAt)
        : (Number.isFinite(latestPt?.reset) ? latestPt.reset : null);
      const locked = entry.provider === 'antigravity' && isWeeklyLockedForAntigravity(groupWindows, entry.window?.label || entry.key);
      const stale = providerObj && (providerObj.status !== 'ok' || providerObj.stale);
      const staleBadge = stale && latestPt
        ? `<span class="qm-badge qm-badge-warn">上次有效读数 · ${escapeHtml(formatTimeShort(latestPt.at))}</span>`
        : '';
      const lockBanner = locked
        ? `<div class="qm-lock-banner">受周限额锁死，需等 Weekly 刷新恢复</div>`
        : '';

      return `
        <article class="qm-pool-card${isHero ? ' is-hero' : ''}${isFeatured ? ' is-featured' : ''}${locked ? ' is-locked' : ''}">
          <div class="qm-pool-head">
            <div class="qm-pool-title-wrap">
              <span class="qm-pool-name">${escapeHtml(entry.window?.label || entry.key)}</span>
              ${staleBadge}
            </div>
            <span class="qm-pool-val${latestVal !== null && latestVal <= 15 ? ' is-low' : ''}">${escapeHtml(valueText)}</span>
          </div>
          ${lockBanner}
          <div class="qm-pool-meta">
            <span class="qm-runway${runway.depleting ? ' is-active' : ''}">${escapeHtml(runway.text)}</span>
            <span class="qm-reset-hint">${resetMs ? `重置 ${escapeHtml(formatDateTime(resetMs))}` : '无固定重置时间'}</span>
          </div>
          <div class="qm-chart-wrap">${buildTrendSvg(entry, fromMs, nowMs, { featured: isFeatured })}</div>
        </article>
      `;
    }

    function renderQuotaTrends() {
      if (!trendsRoot) return;
      const nowMs = state.historyData?.now || Date.now();
      const fromMs = state.historyData?.from || (nowMs - 7 * 24 * 3600 * 1000);
      const activePlatform = state.radarPlatform === 'codex' ? 'codex' : 'antigravity';
      const groups = groupVisibleWindows().filter((g) => g.provider === activePlatform);
      const pMap = activeProvidersMap();

      const primarySpanBtns = PRIMARY_SPANS.map((s) => (
        `<button type="button" class="qm-span-btn${state.span === s.id ? ' is-active' : ''}" data-qm-span="${s.id}">${s.label}</button>`
      )).join('');
      const extraSpanBtns = EXTRA_SPANS.map((s) => (
        `<button type="button" class="qm-span-btn${state.span === s.id ? ' is-active' : ''}" data-qm-span="${s.id}">${s.label}</button>`
      )).join('');

      const renderGroupSection = (group, isHero) => {
        const providerObj = pMap.get(`${group.provider}|${group.account}`);
        const isGeminiWeekly = (entry) => {
          const text = `${entry.window?.label || ''} ${entry.key || ''}`.toLowerCase();
          return entry.provider === 'antigravity' && text.includes('gemini') && text.includes('week');
        };
        const poolRank = (entry) => {
          const text = `${entry.window?.label || ''} ${entry.key || ''}`.toLowerCase();
          if (entry.provider === 'antigravity') {
            if (text.includes('gemini') && text.includes('week')) return 0;
            if (text.includes('gemini') && (text.includes('5-hour') || text.includes('5h'))) return 1;
            if ((text.includes('claude') || text.includes('gpt')) && text.includes('week')) return 2;
            if (text.includes('claude') || text.includes('gpt')) return 3;
          }
          return 10;
        };
        const orderedWindows = [...group.windows].sort((a, b) => poolRank(a) - poolRank(b));
        const cards = orderedWindows
          .map((entry) => renderPoolCard(entry, orderedWindows, providerObj, fromMs, nowMs, isHero, isGeminiWeekly(entry)))
          .join('');
        return `
          <section class="qm-section${isHero ? ' is-hero-section' : ''}">
            <div class="qm-section-head">
              <h3 class="qm-section-title">${escapeHtml(group.providerLabel)}${group.account ? ` <span class="qm-section-sub">${escapeHtml(group.account)}</span>` : ''}</h3>
              <span class="qm-section-count">${orderedWindows.length} 个额度池</span>
            </div>
            <div class="qm-pool-grid${isHero ? ' is-hero-grid' : ''}">${cards}</div>
          </section>
        `;
      };

      const ledger = buildDeltaLedger(groups);
      const ledgerRows = ledger.length
        ? ledger.map((r) => {
          let deltaHtml = '<span class="qm-delta-flat">—</span>';
          if (r.delta !== null) {
            const rounded = r.unit === 'pp' ? Math.round(r.delta) : Number(r.delta.toFixed(2));
            if (rounded > 0) deltaHtml = `<span class="qm-delta-up">+${rounded}${r.unit === 'pp' ? '%' : ''}</span>`;
            else if (rounded < 0) deltaHtml = `<span class="qm-delta-down">${rounded}${r.unit === 'pp' ? '%' : ''}</span>`;
            else deltaHtml = '<span class="qm-delta-flat">0</span>';
          }
          return `
            <tr>
              <td>${escapeHtml(formatDateTime(r.at))}</td>
              <td>${escapeHtml(r.providerLabel)} · ${escapeHtml(r.windowLabel)}</td>
              <td class="qm-num">${escapeHtml(r.valueText)}</td>
              <td class="qm-num">${deltaHtml}</td>
            </tr>
          `;
        }).join('')
        : `<tr><td colspan="4" class="qm-empty-cell">暂无有效采样记录，后台每 60 秒自动采样入库</td></tr>`;

      const emptyState = !groups.length
        ? `<div class="qm-empty-box">${activePlatform === 'codex' ? 'Codex 当前未登录或暂无历史采样数据。' : '暂无 Antigravity 额度数据，请点击右上角「立即采样」刷新。'}</div>`
        : '';

      trendsRoot.innerHTML = `
        <div class="qm-toolbar">
          <div class="qm-toolbar-left">
            <div class="qm-span-group qm-platform-tabs" role="tablist" aria-label="走势平台">
              <button type="button" role="tab" class="qm-span-btn${activePlatform === 'antigravity' ? ' is-active' : ''}" aria-selected="${activePlatform === 'antigravity' ? 'true' : 'false'}" data-qm-platform="antigravity">反重力 (Antigravity)</button>
              <button type="button" role="tab" class="qm-span-btn${activePlatform === 'codex' ? ' is-active' : ''}" aria-selected="${activePlatform === 'codex' ? 'true' : 'false'}" data-qm-platform="codex">Codex</button>
            </div>
            <div class="qm-span-group qm-span-primary" role="group" aria-label="常用时间跨度">${primarySpanBtns}</div>
            <div class="qm-span-group qm-span-extra" role="group" aria-label="其他时间跨度">${extraSpanBtns}</div>
          </div>
          <div class="qm-toolbar-right">
            <span class="qm-meta-note">SQLite 历史库 · 60秒后台常驻采样</span>
            <button type="button" class="qm-action-btn" data-qm-action="refresh-trends">${state.loadingHistory ? '采样中…' : '立即采样'}</button>
          </div>
        </div>
        ${emptyState}
        ${groups.map((g) => renderGroupSection(g, true)).join('')}
        <section class="qm-section">
          <div class="qm-section-head">
            <h3 class="qm-section-title">分钟级变化流水表</h3>
            <span class="qm-section-count">最近 ${ledger.length} 条有效采样</span>
          </div>
          <div class="qm-table-wrap">
            <table class="qm-table">
              <thead>
                <tr><th>时间</th><th>平台 / 池子</th><th class="qm-num">剩余额度</th><th class="qm-num">较上次变化</th></tr>
              </thead>
              <tbody>${ledgerRows}</tbody>
            </table>
          </div>
        </section>
      `;
    }

    function renderRefreshMonitor() {
      if (!refreshRoot) return;
      const nowMs = Date.now();
      const s = getSettings?.() || {};
      const notifyOfficial = s.quotaMonitorNotifyOfficialDrop !== false;
      const notifyRefill = s.quotaMonitorNotifyLocalRefill !== false;
      const notifyLow = s.quotaMonitorNotifyLowQuota !== false;
      const lowThreshold = Number.isFinite(Number(s.quotaMonitorLowThreshold)) ? Number(s.quotaMonitorLowThreshold) : 15;

      const agy = state.radarData?.antigravity;
      const codex = state.radarData?.codex;

      const agyPoolsHtml = (agy?.latest?.pools || []).map((tag) => `<span class="qm-tag">${escapeHtml(tag)}</span>`).join('');
      const agyInterval = [
        agy?.averageIntervalDays ? `平均 ${agy.averageIntervalDays.toFixed(1)} 天` : '',
        agy?.medianIntervalDays ? `中位 ${agy.medianIntervalDays.toFixed(1)} 天` : ''
      ].filter(Boolean).join(' · ') || '等待历史间隔数据';

      const codexScheduled = codex?.scheduledFor
        ? `<div class="qm-badge qm-badge-info">已排期预告：${escapeHtml(formatDateTime(Date.parse(codex.scheduledFor)))}${codex.scheduledResetType ? ` (${escapeHtml(codex.scheduledResetType)})` : ''}</div>`
        : '';

      const activePlatform = state.radarPlatform === 'codex' ? 'codex' : 'antigravity';
      const groups = groupVisibleWindows().filter((g) => g.provider === activePlatform);
      const localCards = [];
      for (const g of groups) {
        for (const entry of g.windows) {
          const pts = entry.points || [];
          const latestPt = pts.length ? pts[pts.length - 1] : null;
          const latestVal = latestPt ? toRemainingValue(entry, latestPt.value) : null;
          const resetMs = Number.isFinite(Date.parse(entry.window?.resetsAt))
            ? Date.parse(entry.window.resetsAt)
            : (Number.isFinite(latestPt?.reset) ? latestPt.reset : null);
          const timeLeftMs = resetMs ? resetMs - nowMs : null;

          const recentRefill = (state.historyData?.refills || []).find(
            (r) => r.provider === entry.provider && r.windowKey === entry.key && (nowMs - r.at) <= 30 * 60 * 1000
          );

          let badgeHtml = '<span class="qm-badge qm-badge-mid">🟡 消耗中</span>';
          if (latestVal !== null && latestVal <= 0) {
            badgeHtml = '<span class="qm-badge qm-badge-err">🔴 已耗尽等刷新</span>';
          } else if (recentRefill || (entry.unit === 'pp' && latestVal >= 99 && pts.length >= 2 && toRemainingValue(entry, pts[pts.length - 2].value) < 95)) {
            badgeHtml = '<span class="qm-badge qm-badge-ok">🟢 刚刷新</span>';
          }

          const expiringSoon = entry.unit === 'pp'
            && latestVal !== null && latestVal > 30
            && timeLeftMs !== null && timeLeftMs > 0 && timeLeftMs < 6 * 3600 * 1000;

          localCards.push(`
            <article class="qm-local-card">
              <div class="qm-local-head">
                <div>
                  <div class="qm-local-provider">${escapeHtml(g.providerLabel)}</div>
                  <div class="qm-local-pool">${escapeHtml(entry.window?.label || entry.key)}</div>
                </div>
                ${badgeHtml}
              </div>
              <div class="qm-local-metrics">
                <div class="qm-local-val">${escapeHtml(formatQuotaValue(entry, latestVal))}</div>
                <div class="qm-local-reset">
                  <div>预计刷新：${resetMs ? escapeHtml(formatDateTime(resetMs)) : '—'}</div>
                  <div class="qm-countdown" ${resetMs ? `data-reset-ms="${resetMs}"` : ''}>${resetMs ? escapeHtml(formatCountdownSeconds(timeLeftMs)) : '无倒计时'}</div>
                </div>
              </div>
              ${expiringSoon ? `<div class="qm-surplus-tip">临期余量提醒：距刷新不足 6 小时，仍剩 ${Math.round(latestVal)}% 可用</div>` : ''}
            </article>
          `);
        }
      }

      const officialHistory = (state.radarData?.history || []).filter((item) => item.platform === activePlatform);
      const localHistoryAll = (state.historyData?.refills || []).filter((item) => item.provider === activePlatform);
      const isWeeklyRefill = (item) => /week/i.test(`${item.windowLabel || ''} ${item.windowKey || ''}`);
      const localWeeklyHistory = localHistoryAll.filter(isWeeklyRefill);
      const local5hHistory = localHistoryAll.filter((item) => !isWeeklyRefill(item));
      const activeLocalHistory = state.historyTab === 'local-weekly' ? localWeeklyHistory : local5hHistory;

      const historyBody = state.historyTab === 'official'
        ? (officialHistory.length
          ? officialHistory.map((item) => `
              <tr>
                <td>${escapeHtml(formatDateTime(Date.parse(item.at)))}</td>
                <td>${item.platform === 'antigravity' ? 'Antigravity' : 'Codex'} · ${escapeHtml(item.author || '')}</td>
                <td>${escapeHtml(item.textZh || item.textOriginal || '官方全局重置')}${(item.pools || []).length ? ` <span class="qm-tag">${escapeHtml(item.pools.join(', '))}</span>` : ''}</td>
                <td class="qm-num">${item.url ? `<button type="button" class="qm-link-btn" data-qm-url="${escapeHtml(item.url)}">原推 ↗</button>` : '—'}</td>
              </tr>
            `).join('')
          : `<tr><td colspan="4" class="qm-empty-cell">${state.loadingRadar ? '正在拉取官方雷达数据…' : '暂无官方历史空投记录（或网络受限）'}</td></tr>`)
        : (activeLocalHistory.length
          ? activeLocalHistory.map((item) => {
            const fromRemain = toRemainingValue(item, item.fromValue);
            const toRemain = toRemainingValue(item, item.toValue);
            return `
              <tr>
                <td>${escapeHtml(formatDateTime(item.at))}</td>
                <td>${escapeHtml(item.providerLabel || item.provider)} · ${escapeHtml(item.windowLabel || item.windowKey)}</td>
                <td class="qm-num">${escapeHtml(formatQuotaValue(item, fromRemain))} → ${escapeHtml(formatQuotaValue(item, toRemain))}</td>
                <td class="qm-num">${item.reason === 'reset' ? '周期刷新' : '额度回升'}</td>
              </tr>
            `;
          }).join('')
          : `<tr><td colspan="4" class="qm-empty-cell">${state.historyTab === 'local-weekly' ? '暂无周额度历史回满记录' : '暂无 5h 历史回满记录'}</td></tr>`);

      const historyHead = state.historyTab === 'official'
        ? '<tr><th>时间</th><th>平台 / 发布者</th><th>中文公告与涉及池子</th><th class="qm-num">链接</th></tr>'
        : '<tr><th>时间</th><th>平台 / 池子</th><th class="qm-num">剩余额度变化</th><th class="qm-num">识别方式</th></tr>';

      const activeRadar = activePlatform === 'antigravity' ? agy : codex;
      const scheduledMs = activeRadar?.scheduledFor ? Date.parse(activeRadar.scheduledFor) : NaN;
      const hasScheduled = Number.isFinite(scheduledMs);
      const scheduledTypeLabel = activeRadar?.scheduledResetType === 'banked' ? '留存重置 (Banked)' : '常规重置 (Regular)';
      const forecastBannerHtml = hasScheduled
        ? `
          <div class="qm-forecast-banner is-scheduled">
            <div class="qm-forecast-left">
              <span class="qm-forecast-pill">官方重置预告</span>
              <span class="qm-forecast-text">预计 <strong>${escapeHtml(formatDateTime(scheduledMs))}</strong> 执行 <strong>${escapeHtml(scheduledTypeLabel)}</strong></span>
            </div>
            <div class="qm-forecast-right">
              <span class="qm-countdown" data-reset-ms="${scheduledMs}">${escapeHtml(formatCountdownSeconds(scheduledMs - nowMs))}</span>
              ${activeRadar?.scheduledUrl ? `<button type="button" class="qm-link-btn" data-qm-url="${escapeHtml(activeRadar.scheduledUrl)}">查看预告 ↗</button>` : ''}
            </div>
          </div>
        `
        : `
          <div class="qm-forecast-banner is-idle">
            <div class="qm-forecast-left">
              <span class="qm-forecast-pill is-idle">重置预告</span>
              <span class="qm-forecast-text">当前暂无官方排期预告 · 历史间隔 ${escapeHtml(activePlatform === 'antigravity' ? agyInterval : (codex?.averageIntervalDays ? `平均 ${codex.averageIntervalDays.toFixed(1)} 天` : '持续监测中'))}</span>
            </div>
            <div class="qm-forecast-right">
              <span class="qm-forecast-prob">下次空投概率：<strong>${activeRadar?.dropLikelihoodPct !== null && activeRadar?.dropLikelihoodPct !== undefined ? `${activeRadar.dropLikelihoodPct}%` : '—'}</strong></span>
            </div>
          </div>
        `;

      const buildResetCalendarHtml = () => {
        const dayMap = new Map();
        for (const item of officialHistory) {
          const ts = Date.parse(item.at);
          if (!Number.isFinite(ts)) continue;
          const d = new Date(ts);
          const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
          const prev = dayMap.get(key) || { count: 0, type: 'regular', items: [] };
          prev.count += 1;
          if (String(item.resetType || '').toLowerCase() === 'banked') prev.type = 'banked';
          prev.items.push(item);
          dayMap.set(key, prev);
        }

        const today = new Date(nowMs);
        today.setHours(0, 0, 0, 0);
        const todayKey = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
        const todayDow = (today.getDay() + 6) % 7; // Mon=0 .. Sun=6
        const endSunday = new Date(today.getTime() + (6 - todayDow) * 86_400_000);

        let earliestMs = today.getTime() - 28 * 7 * 86_400_000;
        for (const item of officialHistory) {
          const ts = Date.parse(item.at);
          if (Number.isFinite(ts) && ts < earliestMs) earliestMs = ts;
        }
        const startDate = new Date(earliestMs);
        startDate.setHours(0, 0, 0, 0);
        const startDow = (startDate.getDay() + 6) % 7;
        const startMonday = new Date(startDate.getTime() - startDow * 86_400_000);

        const weeks = [];
        const cursor = new Date(startMonday.getTime());
        while (cursor.getTime() <= endSunday.getTime() && weeks.length < 56) {
          const weekCells = [];
          let monthLabel = '';
          for (let dow = 0; dow < 7; dow += 1) {
            const cellDate = new Date(cursor.getTime());
            const key = `${cellDate.getFullYear()}-${pad2(cellDate.getMonth() + 1)}-${pad2(cellDate.getDate())}`;
            if (cellDate.getDate() <= 7 && (weeks.length === 0 || cellDate.getDate() === 1 || dow === 0)) {
              const prevWeek = weeks[weeks.length - 1];
              const mText = `${cellDate.getMonth() + 1}月`;
              if (!monthLabel && (!prevWeek || prevWeek.month !== mText)) {
                monthLabel = mText;
              }
            }
            const info = dayMap.get(key);
            const isFuture = cellDate.getTime() > today.getTime();
            const isToday = key === todayKey;
            let cls = 'qm-cal-cell';
            if (isFuture) cls += ' is-future';
            else if (info) cls += info.type === 'banked' ? ' is-banked' : ' is-regular';
            if (isToday) cls += ' is-today';

            const tipText = info
              ? `${key} · ${info.type === 'banked' ? '留存重置' : '常规重置'} (${info.count} 次)：${String(info.items[0]?.textZh || info.items[0]?.textOriginal || '').replace(/\s+/g, ' ').slice(0, 72)}`
              : (isFuture ? `${key} · 未来日期` : `${key} · 无重置`);
            const cellUrl = info?.items[0]?.url || '';
            weekCells.push(
              `<button type="button" class="${cls}" data-qm-cal-tip="${escapeHtml(tipText)}"${cellUrl ? ` data-qm-url="${escapeHtml(cellUrl)}"` : ''} aria-label="${escapeHtml(tipText)}"></button>`
            );
            cursor.setDate(cursor.getDate() + 1);
          }
          weeks.push({ month: monthLabel, cells: weekCells });
        }

        const monthHeaders = weeks.map((w) => `<span class="qm-cal-month">${escapeHtml(w.month)}</span>`).join('');
        const gridCols = weeks.map((w) => `<div class="qm-cal-col">${w.cells.join('')}</div>`).join('');
        const titlePrefix = activePlatform === 'antigravity' ? 'Antigravity' : 'Codex';

        return `
          <section class="qm-section qm-cal-section">
            <div class="qm-cal-header">
              <div>
                <h3 class="qm-section-title">${titlePrefix} 重置历史</h3>
                <span class="qm-section-sub">完整历史 · 共 ${officialHistory.length} 次官方重置</span>
              </div>
              <div class="qm-cal-legend">
                <span class="qm-cal-legend-item"><i class="qm-cal-swatch is-regular"></i>常规重置</span>
                <span class="qm-cal-legend-item"><i class="qm-cal-swatch is-banked"></i>留存重置</span>
                <span class="qm-cal-legend-item"><i class="qm-cal-swatch is-empty"></i>无重置</span>
              </div>
            </div>
            <div class="qm-cal-card">
              <div class="qm-cal-scroll">
                <div class="qm-cal-months-row">
                  <span class="qm-cal-dow-spacer"></span>
                  <div class="qm-cal-months">${monthHeaders}</div>
                </div>
                <div class="qm-cal-body">
                  <div class="qm-cal-dows">
                    <span></span><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span>
                  </div>
                  <div class="qm-cal-grid">${gridCols}</div>
                </div>
              </div>
              <div class="qm-cal-status" data-qm-cal-status>悬停日期方块查看详情，点击橙色重置方块可打开原推</div>
            </div>
          </section>
        `;
      };

      const radarCardHtml = activePlatform === 'antigravity'
        ? `
          <article class="qm-radar-card is-primary">
            <div class="qm-radar-head">
              <div>
                <h3 class="qm-radar-title">Antigravity 官方全局空投雷达</h3>
                <div class="qm-radar-sub">来源：antigravity-resets / varunreset · @_mohansolo / @antigravity</div>
              </div>
              <div class="qm-prob-pill">
                <span class="qm-prob-label">下次空投概率</span>
                <span class="qm-prob-val">${agy?.dropLikelihoodPct !== null && agy?.dropLikelihoodPct !== undefined ? `${agy.dropLikelihoodPct}%` : '—'}</span>
              </div>
            </div>
            <div class="qm-radar-stats">
              <div class="qm-stat-box"><span>距上次全局重置</span><strong>${agy?.lastResetAt ? escapeHtml(formatElapsedSince(agy.lastResetAt, nowMs)) : '暂无数据'}</strong></div>
              <div class="qm-stat-box"><span>历史间隔统计</span><strong>${escapeHtml(agyInterval)}</strong></div>
            </div>
            <div class="qm-tweet-box">
              <div class="qm-tweet-meta">
                <span>${escapeHtml(agy?.latest?.author || '@_mohansolo')} · ${agy?.latest?.at ? escapeHtml(formatDateTime(Date.parse(agy.latest.at))) : '暂无最新推文'}</span>
                <div class="qm-tag-list">${agyPoolsHtml}</div>
              </div>
              <p class="qm-tweet-text">${escapeHtml(agy?.latest?.textZh || '暂未获取到官方中文重置公告，请点击右上角「立即检测」重试。')}</p>
              <div class="qm-tweet-actions">
                ${agy?.latest?.url ? `<button type="button" class="qm-link-btn" data-qm-url="${escapeHtml(agy.latest.url)}">外部浏览器打开原推 ↗</button>` : ''}
                <button type="button" class="qm-link-btn" data-qm-url="${escapeHtml(agy?.pageUrl || 'https://antigravity-resets.com/')}">打开 Antigravity Resets ↗</button>
              </div>
            </div>
            ${forecastBannerHtml}
          </article>
        `
        : `
          <article class="qm-radar-card is-primary">
            <div class="qm-radar-head">
              <div>
                <h3 class="qm-radar-title">Codex Tibo 全局重置雷达</h3>
                <div class="qm-radar-sub">来源：codex-resets.com · @thsottiaux</div>
              </div>
              <div class="qm-prob-pill">
                <span class="qm-prob-label">预测概率</span>
                <span class="qm-prob-val">${codex?.dropLikelihoodPct !== null && codex?.dropLikelihoodPct !== undefined ? `${codex.dropLikelihoodPct}%` : '—'}</span>
              </div>
            </div>
            ${codexScheduled}
            <div class="qm-radar-stats">
              <div class="qm-stat-box"><span>距上次全局重置</span><strong>${codex?.lastResetAt ? escapeHtml(formatElapsedSince(codex.lastResetAt, nowMs)) : '暂无数据'}</strong></div>
              <div class="qm-stat-box"><span>状态</span><strong>${escapeHtml(codex?.forecastStatus || '—')}</strong></div>
            </div>
            <div class="qm-tweet-box">
              <div class="qm-tweet-meta"><span>${escapeHtml(codex?.latest?.author || '@thsottiaux')} · ${codex?.latest?.at ? escapeHtml(formatDateTime(Date.parse(codex.latest.at))) : '—'}</span></div>
              <p class="qm-tweet-text">${escapeHtml(codex?.latest?.textZh || '暂无最新 Codex 全局/Banked 重置公告。')}</p>
              <div class="qm-tweet-actions">
                ${codex?.latest?.url ? `<button type="button" class="qm-link-btn" data-qm-url="${escapeHtml(codex.latest.url)}">打开原推 ↗</button>` : ''}
                <button type="button" class="qm-link-btn" data-qm-url="${escapeHtml(codex?.pageUrl || 'https://codex-resets.com/')}">打开 Codex Resets ↗</button>
              </div>
            </div>
            ${forecastBannerHtml}
          </article>
        `;

      const resetCalendarHtml = buildResetCalendarHtml();

      const emptyLocalText = activePlatform === 'codex'
        ? 'Codex 当前未登录或暂无本机额度数据'
        : 'Antigravity 暂无本机额度池子数据';

      refreshRoot.innerHTML = `
        <div class="qm-toolbar">
          <div class="qm-toolbar-left">
            <div class="qm-span-group qm-platform-tabs" role="tablist" aria-label="刷新监控平台">
              <button type="button" role="tab" class="qm-span-btn${activePlatform === 'antigravity' ? ' is-active' : ''}" aria-selected="${activePlatform === 'antigravity' ? 'true' : 'false'}" data-qm-platform="antigravity">反重力 (Antigravity)</button>
              <button type="button" role="tab" class="qm-span-btn${activePlatform === 'codex' ? ' is-active' : ''}" aria-selected="${activePlatform === 'codex' ? 'true' : 'false'}" data-qm-platform="codex">Codex</button>
            </div>
          </div>
          <div class="qm-toolbar-right">
            <button type="button" class="qm-action-btn" data-qm-action="refresh-radar">${state.loadingRadar ? '检测中…' : '立即检测'}</button>
          </div>
        </div>

        <div class="qm-notify-bar">
          <label class="qm-switch"><input type="checkbox" data-qm-pref="quotaMonitorNotifyOfficialDrop" ${notifyOfficial ? 'checked' : ''} /><span>官方新空投桌面通知</span></label>
          <label class="qm-switch"><input type="checkbox" data-qm-pref="quotaMonitorNotifyLocalRefill" ${notifyRefill ? 'checked' : ''} /><span>本机额度回满桌面通知</span></label>
          <label class="qm-switch"><input type="checkbox" data-qm-pref="quotaMonitorNotifyLowQuota" ${notifyLow ? 'checked' : ''} /><span>低额度预警</span></label>
          <label class="qm-threshold-wrap"><span>阈值</span><input type="number" min="1" max="95" step="1" class="qm-threshold-input" data-qm-pref="quotaMonitorLowThreshold" value="${lowThreshold}" /><span>%</span></label>
        </div>

        <section class="qm-radar-grid is-single">
          ${radarCardHtml}
        </section>

        ${resetCalendarHtml}

        <section class="qm-section">
          <div class="qm-section-head">
            <h3 class="qm-section-title">本机池子刷新看板</h3>
            <span class="qm-section-count">${localCards.length} 个已登录池子 · 秒级倒计时</span>
          </div>
          <div class="qm-local-grid">${localCards.length ? localCards.join('') : `<div class="qm-empty-box">${emptyLocalText}</div>`}</div>
        </section>

        <section class="qm-section">
          <div class="qm-section-head">
            <div class="qm-subtabs" role="tablist">
              <button type="button" class="qm-subtab${state.historyTab === 'official' ? ' is-active' : ''}" data-qm-htab="official">官方历次空投记录 (${officialHistory.length})</button>
              <button type="button" class="qm-subtab${state.historyTab === 'local-5h' ? ' is-active' : ''}" data-qm-htab="local-5h">5h 历史回满 (${local5hHistory.length})</button>
              <button type="button" class="qm-subtab${state.historyTab === 'local-weekly' ? ' is-active' : ''}" data-qm-htab="local-weekly">周额度历史回满 (${localWeeklyHistory.length})</button>
            </div>
          </div>
          <div class="qm-table-wrap">
            <table class="qm-table">
              <thead>${historyHead}</thead>
              <tbody>${historyBody}</tbody>
            </table>
          </div>
        </section>
      `;
    }

    if (trendsRoot) {
      trendsRoot.addEventListener('click', (event) => {
        const platformBtn = event.target.closest('[data-qm-platform]');
        if (platformBtn) {
          state.radarPlatform = platformBtn.dataset.qmPlatform === 'codex' ? 'codex' : 'antigravity';
          renderQuotaTrends();
          return;
        }
        const spanBtn = event.target.closest('[data-qm-span]');
        if (spanBtn) {
          void loadHistory({ span: spanBtn.dataset.qmSpan });
          return;
        }
        const actionBtn = event.target.closest('[data-qm-action="refresh-trends"]');
        if (actionBtn) {
          void (async () => {
            await global.tokenMonitor?.refreshQuotaMonitorNow?.();
            await loadHistory({ span: state.span });
          })();
        }
      });
    }

    if (refreshRoot) {
      refreshRoot.addEventListener('click', (event) => {
        const platformBtn = event.target.closest('[data-qm-platform]');
        if (platformBtn) {
          state.radarPlatform = platformBtn.dataset.qmPlatform === 'codex' ? 'codex' : 'antigravity';
          renderRefreshMonitor();
          return;
        }
        const urlBtn = event.target.closest('[data-qm-url]');
        if (urlBtn) {
          void global.tokenMonitor?.openExternalUrl?.(urlBtn.dataset.qmUrl);
          return;
        }
        const htab = event.target.closest('[data-qm-htab]');
        if (htab) {
          state.historyTab = htab.dataset.qmHtab;
          renderRefreshMonitor();
          return;
        }
        const actionBtn = event.target.closest('[data-qm-action="refresh-radar"]');
        if (actionBtn) {
          void (async () => {
            await global.tokenMonitor?.refreshQuotaMonitorNow?.();
            await Promise.all([loadRadar({ force: true }), loadHistory({ span: state.span })]);
          })();
        }
      });
      refreshRoot.addEventListener('mouseover', (event) => {
        const cell = event.target.closest('[data-qm-cal-tip]');
        if (!cell) return;
        const statusEl = refreshRoot.querySelector('[data-qm-cal-status]');
        if (statusEl) statusEl.textContent = cell.dataset.qmCalTip || '';
      });
      refreshRoot.addEventListener('change', (event) => {
        const input = event.target.closest('[data-qm-pref]');
        if (!input) return;
        const key = input.dataset.qmPref;
        if (input.type === 'checkbox') {
          void saveSettings?.({ [key]: input.checked });
        } else if (input.type === 'number') {
          const val = Math.max(1, Math.min(95, Math.round(Number(input.value) || 15)));
          input.value = String(val);
          void saveSettings?.({ [key]: val });
        }
      });
    }

    function setActivePage(page) {
      state.activePage = page;
      if (page === 'quota-trends') {
        stopCountdownTicker();
        renderQuotaTrends();
        void loadHistory({ span: state.span });
      } else if (page === 'refresh-monitor') {
        renderRefreshMonitor();
        startCountdownTicker();
        void Promise.all([loadHistory({ span: state.span }), loadRadar({ force: false })]);
      } else {
        stopCountdownTicker();
      }
    }

    function onStatsPush() {
      if (state.activePage === 'quota-trends' || state.activePage === 'refresh-monitor') {
        void loadHistory({ span: state.span });
      }
    }

    return {
      setActivePage,
      onStatsPush,
      loadHistory,
      loadRadar
    };
  }

  global.TokenMonitorQuotaViews = {
    createQuotaMonitorController,
    computeRunway,
    formatCountdownSeconds
  };
})(window);
