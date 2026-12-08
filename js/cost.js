/**
 * 多模型 API 成本测算与排序模块
 * 数据来源：本地 ./data/models.json，严禁在浏览器端发起外部报价请求。
 */

import { estimateTokensForProvider } from './tokenizer.js';

/**
 * 从本地静态 JSON 加载模型报价列表
 * @param {string} [url='./data/models.json']
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function loadModels(url = './data/models.json') {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`加载模型配置失败：HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.models)) return payload.models;
  throw new Error('data/models.json 格式无效，期望为模型对象数组');
}

/**
 * 计算单次输入成本（考虑缓存命中率与 cached_input_price_per_1m === null 兼容）
 * @param {number} tokens
 * @param {number} inputPricePer1M
 * @param {number|null} cachedPricePer1M
 * @param {number} cacheHitRate  0 ~ 1 之间
 * @returns {number}
 */
function calcSingleInputUsd(tokens, inputPricePer1M, cachedPricePer1M, cacheHitRate) {
  const safeTokens = Math.max(0, Number(tokens) || 0);
  const stdRate = Math.max(0, Number(inputPricePer1M) || 0);
  const supportsCache =
    typeof cachedPricePer1M === 'number' && Number.isFinite(cachedPricePer1M) && cachedPricePer1M >= 0;

  if (!supportsCache || cacheHitRate <= 0) {
    return (safeTokens / 1_000_000) * stdRate;
  }

  const effectiveRate = stdRate * (1 - cacheHitRate) + cachedPricePer1M * cacheHitRate;
  return (safeTokens / 1_000_000) * effectiveRate;
}

/**
 * 计算单个模型在优化前后的 Token 与单次/日/月成本及节省比例
 * @param {Record<string, any>} model
 * @param {{
 *   beforeText: string,
 *   afterText: string,
 *   expectedOutputTokens: number,
 *   dailyCalls: number,
 *   cacheHitPercent: number,
 *   currency: 'USD'|'CNY',
 *   usdToCnyRate: number,
 * }} params
 */
export function calculateModelCost(model, params) {
  const expectedOutputTokens = Math.max(0, Number(params.expectedOutputTokens) || 0);
  const dailyCalls = Math.max(1, Number(params.dailyCalls) || 1);
  const cacheHitRate = Math.min(1, Math.max(0, (Number(params.cacheHitPercent) || 0) / 100));
  const currency = params.currency === 'CNY' ? 'CNY' : 'USD';
  const fxRate = currency === 'CNY' ? Math.max(0.01, Number(params.usdToCnyRate) || 7.2) : 1;

  const beforeStat = estimateTokensForProvider(params.beforeText || '', model.provider);
  const afterStat = estimateTokensForProvider(params.afterText || '', model.provider);

  const supportsCache =
    typeof model.cached_input_price_per_1m === 'number' &&
    Number.isFinite(model.cached_input_price_per_1m);

  const outputPrice = Math.max(0, Number(model.output_price_per_1m) || 0);
  const singleOutputUsd = (expectedOutputTokens / 1_000_000) * outputPrice;

  const beforeSingleUsd =
    calcSingleInputUsd(
      beforeStat.tokens,
      model.input_price_per_1m,
      model.cached_input_price_per_1m,
      cacheHitRate,
    ) + singleOutputUsd;

  const afterSingleUsd =
    calcSingleInputUsd(
      afterStat.tokens,
      model.input_price_per_1m,
      model.cached_input_price_per_1m,
      cacheHitRate,
    ) + singleOutputUsd;

  const beforeDailyUsd = beforeSingleUsd * dailyCalls;
  const afterDailyUsd = afterSingleUsd * dailyCalls;
  const beforeMonthlyUsd = beforeDailyUsd * 30;
  const afterMonthlyUsd = afterDailyUsd * 30;

  const savedMonthlyUsd = Math.max(0, beforeMonthlyUsd - afterMonthlyUsd);
  const savedPercent =
    beforeMonthlyUsd > 0 ? Math.max(0, ((beforeMonthlyUsd - afterMonthlyUsd) / beforeMonthlyUsd) * 100) : 0;

  const contextWindow = Number(model.context_window) || 0;
  const totalAfterPerCall = afterStat.tokens + expectedOutputTokens;

  return {
    model,
    beforeTokens: beforeStat.tokens,
    afterTokens: afterStat.tokens,
    exactTokens: beforeStat.exact,
    encodingLabel: beforeStat.encodingLabel,
    supportsCache,
    exceedsContext: contextWindow > 0 && totalAfterPerCall > contextWindow,
    currency,
    beforeSingle: beforeSingleUsd * fxRate,
    afterSingle: afterSingleUsd * fxRate,
    beforeDaily: beforeDailyUsd * fxRate,
    afterDaily: afterDailyUsd * fxRate,
    beforeMonthly: beforeMonthlyUsd * fxRate,
    afterMonthly: afterMonthlyUsd * fxRate,
    savedMonthly: savedMonthlyUsd * fxRate,
    savedPercent,
  };
}

/**
 * 批量计算全部模型并按指定字段排序
 * @param {Array<Record<string, any>>} models
 * @param {Record<string, any>} params
 * @param {'afterMonthlyAsc'|'savedMonthlyDesc'|'savedPctDesc'|'providerAsc'} [sortBy='afterMonthlyAsc']
 */
export function calculateAllModelCosts(models, params, sortBy = 'afterMonthlyAsc') {
  const rows = (models || []).map((m) => calculateModelCost(m, params));

  rows.sort((a, b) => {
    if (sortBy === 'savedMonthlyDesc') return b.savedMonthly - a.savedMonthly;
    if (sortBy === 'savedPctDesc') return b.savedPercent - a.savedPercent;
    if (sortBy === 'providerAsc') return a.model.provider.localeCompare(b.model.provider, 'zh-CN');
    return a.afterMonthly - b.afterMonthly;
  });

  return rows;
}

/**
 * 格式化金额展示（小额单次成本保留 5~6 位小数，日/月金额保留 2~4 位小数）
 * @param {number} amount
 * @param {'USD'|'CNY'} currency
 * @param {'single'|'period'} [scale='period']
 * @returns {string}
 */
export function formatCurrency(amount, currency = 'USD', scale = 'period') {
  const symbol = currency === 'CNY' ? '¥' : '$';
  const val = Math.max(0, Number(amount) || 0);
  if (val === 0) return `${symbol}0.00`;

  if (scale === 'single') {
    if (val < 0.0001) return `${symbol}${val.toFixed(6)}`;
    if (val < 0.01) return `${symbol}${val.toFixed(5)}`;
    return `${symbol}${val.toFixed(4)}`;
  }

  if (val < 0.01) return `${symbol}${val.toFixed(4)}`;
  if (val < 1) return `${symbol}${val.toFixed(3)}`;
  return `${symbol}${val.toFixed(2)}`;
}
