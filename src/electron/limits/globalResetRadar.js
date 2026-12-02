'use strict';

const { appVersion } = require('../../shared/appVersion');
const { normalizeCodexResetForecast } = require('../providers/codex/resetForecast');

const ANTIGRAVITY_STATUS_URLS = [
  'https://antigravity-resets.com/api/v1/status',
  'https://varunreset.com/api/status',
  'https://agyresets.com/api/v1/status'
];
const ANTIGRAVITY_RESETS_URLS = [
  'https://antigravity-resets.com/api/v1/resets',
  'https://agyresets.com/api/v1/resets'
];
const CODEX_STATUS_URL = 'https://codex-resets.com/api/v1/status';
const CODEX_RESETS_URL = 'https://codex-resets.com/api/v1/resets';
const DEFAULT_CACHE_MS = 5 * 60 * 1000;
const DEFAULT_ERROR_CACHE_MS = 45 * 1000;
const DEFAULT_TIMEOUT_MS = 7000;
const USER_AGENT = `TokenMonitor/${appVersion()} (+https://github.com/Javis603/token-monitor)`;

function firstDefined(...values) {
  return values.find((v) => v !== undefined && v !== null && v !== '');
}

function asObj(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function finiteNum(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isoDate(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

function pickZhText(item) {
  const obj = asObj(item);
  const i18n = asObj(firstDefined(obj.textI18n, obj.text_i18n, obj.i18n, obj.translations));
  const raw = firstDefined(
    i18n['zh-CN'],
    i18n['zh_CN'],
    i18n.zhCN,
    i18n.zh,
    obj.textZh,
    obj.text_zh,
    obj.summaryZh,
    obj.summary_zh,
    obj.text,
    obj.tweetText,
    obj.tweet_text,
    obj.message,
    obj.summary,
    obj.title
  );
  return typeof raw === 'string' ? raw.trim() : '';
}

function pickOriginalText(item) {
  const obj = asObj(item);
  const raw = firstDefined(obj.text, obj.tweetText, obj.tweet_text, obj.message, obj.summary, obj.title);
  return typeof raw === 'string' ? raw.trim() : '';
}

function normalizePools(item) {
  const obj = asObj(item);
  const raw = firstDefined(obj.pools, obj.models, obj.modelPools, obj.affectedPools, obj.tags, obj.scope);
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(/[,/|+]/).map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function normalizeResetItem(item, platform) {
  const obj = asObj(item);
  const tweet = asObj(firstDefined(obj.tweet, obj.post, obj.announcement));
  const merged = { ...tweet, ...obj };
  const at = isoDate(firstDefined(
    merged.resetAt,
    merged.reset_at,
    merged.occurredAt,
    merged.occurred_at,
    merged.announcedAt,
    merged.announced_at,
    merged.createdAt,
    merged.created_at,
    merged.postedAt,
    merged.posted_at,
    merged.timestamp,
    merged.date
  ));
  const author = String(firstDefined(
    merged.author,
    merged.handle,
    merged.username,
    merged.account,
    platform === 'codex' ? '@thsottiaux' : '@_mohansolo'
  ) || '').trim();
  const url = String(firstDefined(
    merged.tweetUrl,
    merged.tweet_url,
    merged.url,
    merged.link,
    merged.sourceUrl,
    merged.source_url
  ) || '').trim();
  const id = String(firstDefined(merged.id, merged.tweetId, merged.tweet_id, at, url) || '');
  const textZh = pickZhText(merged);
  const textOriginal = pickOriginalText(merged);
  const pools = normalizePools(merged);
  const resetType = String(firstDefined(merged.resetType, merged.reset_type, merged.type, merged.kind) || '').trim();
  return {
    id: id || `${platform}:${at}`,
    platform,
    at,
    author: author.startsWith('@') || !author ? author : `@${author}`,
    textZh: textZh || textOriginal,
    textOriginal,
    pools,
    url: /^https?:\/\//i.test(url) ? url : '',
    resetType
  };
}

function extractResetsArray(payload, platform) {
  if (Array.isArray(payload)) {
    return payload.map((item) => normalizeResetItem(item, platform)).filter((item) => item.at || item.textZh);
  }
  const obj = asObj(payload);
  const data = asObj(firstDefined(obj.data, obj));
  const list = firstDefined(data.resets, data.items, data.history, data.events, obj.resets, obj.items, obj.history);
  if (!Array.isArray(list)) return [];
  return list.map((item) => normalizeResetItem(item, platform)).filter((item) => item.at || item.textZh);
}

function normalizeAntigravityRadar(statusPayload, resetsPayload, secondaryPayload, checkedAt) {
  const primary = asObj(firstDefined(asObj(statusPayload).data, statusPayload));
  const secondary = asObj(firstDefined(asObj(secondaryPayload).data, secondaryPayload));
  const stats = asObj(firstDefined(primary.stats, primary.metrics, primary.intervals, secondary.stats));
  const forecast = asObj(firstDefined(primary.forecast, primary.prediction, primary.watch, secondary.forecast));
  const history = extractResetsArray(resetsPayload, 'antigravity');
  const latestRaw = firstDefined(
    primary.latestReset,
    primary.latest_reset,
    primary.lastReset,
    primary.last_reset,
    secondary.latestReset,
    secondary.last_reset,
    history[0]
  );
  const latest = latestRaw && typeof latestRaw === 'object'
    ? (latestRaw.platform === 'antigravity' ? latestRaw : normalizeResetItem(latestRaw, 'antigravity'))
    : (history[0] || null);

  const lastResetAt = isoDate(firstDefined(
    latest?.at,
    primary.lastResetAt,
    primary.last_reset_at,
    secondary.lastResetAt,
    secondary.last_reset_at
  ));
  let dropLikelihoodPct = finiteNum(firstDefined(
    primary.dropLikelihoodPct,
    primary.drop_likelihood_pct,
    forecast.dropLikelihoodPct,
    forecast.drop_likelihood_pct,
    forecast.probabilityPct,
    forecast.probability,
    secondary.dropLikelihoodPct,
    secondary.drop_likelihood_pct
  ));
  if (dropLikelihoodPct !== null && dropLikelihoodPct > 0 && dropLikelihoodPct <= 1) {
    dropLikelihoodPct = Math.round(dropLikelihoodPct * 100);
  }
  const averageIntervalDays = finiteNum(firstDefined(
    primary.averageIntervalDays,
    primary.avgIntervalDays,
    stats.averageIntervalDays,
    stats.avgIntervalDays,
    stats.meanDays,
    secondary.averageIntervalDays
  ));
  const medianIntervalDays = finiteNum(firstDefined(
    primary.medianIntervalDays,
    stats.medianIntervalDays,
    stats.medianDays,
    secondary.medianIntervalDays
  ));
  const upcomingRaw = firstDefined(
    primary.upcomingReset,
    primary.upcoming_reset,
    primary.scheduledReset,
    primary.scheduled_reset,
    secondary.upcomingReset,
    secondary.scheduledReset
  );
  const upcomingObj = upcomingRaw && typeof upcomingRaw === 'object' ? upcomingRaw : null;
  const scheduledFor = upcomingObj
    ? isoDate(firstDefined(upcomingObj.scheduledFor, upcomingObj.scheduled_for, upcomingObj.resetAt, upcomingObj.timestamp, upcomingObj.at))
    : '';
  const scheduledResetType = upcomingObj
    ? String(firstDefined(upcomingObj.resetType, upcomingObj.reset_type, upcomingObj.type, 'regular') || 'regular').trim()
    : '';
  const scheduledTextZh = upcomingObj ? pickZhText(upcomingObj) : '';
  const scheduledUrl = upcomingObj
    ? String(firstDefined(upcomingObj.url, upcomingObj.tweetUrl, upcomingObj.tweet_url, upcomingObj.source?.url) || '').trim()
    : '';
  const available = Boolean(lastResetAt || dropLikelihoodPct !== null || history.length > 0 || scheduledFor);
  return {
    platform: 'antigravity',
    status: available ? 'ok' : 'unavailable',
    checkedAt,
    pageUrl: 'https://antigravity-resets.com/',
    lastResetAt,
    dropLikelihoodPct: dropLikelihoodPct !== null ? Math.max(0, Math.min(100, Math.round(dropLikelihoodPct))) : null,
    averageIntervalDays,
    medianIntervalDays,
    scheduledFor,
    scheduledResetType,
    scheduledTextZh,
    scheduledUrl: /^https?:\/\//i.test(scheduledUrl) ? scheduledUrl : '',
    latest,
    history: history.length ? history : (latest ? [latest] : [])
  };
}

function normalizeCodexRadar(statusPayload, resetsPayload, checkedAt) {
  const forecast = normalizeCodexResetForecast(statusPayload, { checkedAt });
  const raw = asObj(firstDefined(asObj(statusPayload).data, statusPayload));
  const stats = asObj(firstDefined(raw.stats, raw.metrics, raw.intervals));
  const history = extractResetsArray(resetsPayload, 'codex');
  const latestRaw = firstDefined(raw.latestReset, raw.latest_reset, raw.lastReset, raw.last_reset, history[0]);
  const latest = latestRaw && typeof latestRaw === 'object'
    ? (latestRaw.platform === 'codex' ? latestRaw : normalizeResetItem(latestRaw, 'codex'))
    : (history[0] || null);
  const lastResetAt = isoDate(firstDefined(latest?.at, raw.lastResetAt, raw.last_reset_at));
  const dropLikelihoodPct = finiteNum(firstDefined(
    forecast.probabilityPercent,
    raw.dropLikelihoodPct,
    raw.drop_likelihood_pct
  ));
  const averageIntervalDays = finiteNum(firstDefined(raw.averageIntervalDays, stats.averageIntervalDays, stats.meanDays));
  const medianIntervalDays = finiteNum(firstDefined(raw.medianIntervalDays, stats.medianIntervalDays, stats.medianDays));
  const scheduledObj = asObj(firstDefined(raw.scheduled_reset, raw.scheduledReset, raw.upcomingReset));
  const scheduledTextZh = pickZhText(scheduledObj);
  const scheduledUrl = String(firstDefined(scheduledObj.url, scheduledObj.source?.url, scheduledObj.tweetUrl) || '').trim();
  const available = Boolean(forecast.status !== 'unavailable' || lastResetAt || history.length > 0);
  return {
    platform: 'codex',
    status: available ? 'ok' : 'unavailable',
    checkedAt,
    pageUrl: forecast.pageUrl || 'https://codex-resets.com/',
    lastResetAt,
    dropLikelihoodPct: dropLikelihoodPct !== null ? Math.max(0, Math.min(100, Math.round(dropLikelihoodPct))) : null,
    averageIntervalDays,
    medianIntervalDays,
    scheduledFor: forecast.scheduledFor || '',
    scheduledResetType: forecast.scheduledResetType || '',
    scheduledTextZh,
    scheduledUrl: /^https?:\/\//i.test(scheduledUrl) ? scheduledUrl : '',
    forecastStatus: forecast.status || 'unavailable',
    latest,
    history: history.length ? history : (latest ? [latest] : [])
  };
}

async function fetchJsonWithTimeout(url, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (typeof fetchImpl !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      },
      signal: controller.signal
    });
    if (!response?.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFirstOk(urls, fetchImpl, timeoutMs) {
  for (const url of urls) {
    const data = await fetchJsonWithTimeout(url, fetchImpl, timeoutMs);
    if (data && typeof data === 'object') return { url, data };
  }
  return { url: '', data: null };
}

function createGlobalResetRadar({
  fetchImpl = globalThis.fetch,
  now = Date.now,
  cacheMs = DEFAULT_CACHE_MS,
  errorCacheMs = DEFAULT_ERROR_CACHE_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  let cached = null;
  let cachedUntil = 0;
  let inflight = null;

  async function fetchFresh() {
    const checkedAt = new Date(now()).toISOString();
    const [agyStatus, agyResets, varunStatus, codexStatus, codexResets] = await Promise.all([
      fetchFirstOk(ANTIGRAVITY_STATUS_URLS, fetchImpl, timeoutMs),
      fetchFirstOk(ANTIGRAVITY_RESETS_URLS, fetchImpl, timeoutMs),
      fetchJsonWithTimeout('https://varunreset.com/api/status', fetchImpl, timeoutMs),
      fetchJsonWithTimeout(CODEX_STATUS_URL, fetchImpl, timeoutMs),
      fetchJsonWithTimeout(CODEX_RESETS_URL, fetchImpl, timeoutMs)
    ]);

    const antigravity = normalizeAntigravityRadar(agyStatus.data, agyResets.data, varunStatus, checkedAt);
    const codex = normalizeCodexRadar(codexStatus, codexResets, checkedAt);
    const anyOk = antigravity.status === 'ok' || codex.status === 'ok';
    const result = {
      checkedAt,
      antigravity,
      codex,
      history: [...antigravity.history, ...codex.history]
        .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
        .slice(0, 100)
    };
    cached = result;
    cachedUntil = now() + (anyOk ? cacheMs : errorCacheMs);
    return result;
  }

  async function get({ force = false } = {}) {
    if (!force && cached && now() < cachedUntil) return cached;
    if (inflight) return inflight;
    inflight = fetchFresh().finally(() => { inflight = null; });
    return inflight;
  }

  return { get };
}

module.exports = {
  createGlobalResetRadar,
  normalizeAntigravityRadar,
  normalizeCodexRadar,
  normalizeResetItem,
  pickZhText
};
