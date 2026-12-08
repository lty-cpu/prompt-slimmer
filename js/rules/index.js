/**
 * 规则引擎编排入口与三档压缩预设（供浏览器 UI 与 eval/ 评测脚本共享同一真相源）
 * 统一规则接口：{ id, name, description, defaultEnabled, riskLevel, apply(text, ctx) }
 */

import { countOpenAITokens } from '../tokenizer.js';
import { cacheFriendlyRule } from './cache-friendly.js';
import { dedupSentencesRule } from './dedup-sentences.js';
import { fewshotPruneRule } from './fewshot-prune.js';
import { fillerWordsRule } from './filler-words.js';
import { jsonCompactRule } from './json-compact.js';
import { phraseCompressRule } from './phrase-compress.js';
import { whitespacePunctuationRule } from './whitespace-punctuation.js';

export const ALL_RULES = [
  whitespacePunctuationRule,
  fillerWordsRule,
  phraseCompressRule,
  dedupSentencesRule,
  jsonCompactRule,
  fewshotPruneRule,
  cacheFriendlyRule,
];

/**
 * 三档压缩预设（呼应 Ma et al., EMNLP 2026：轻度删词 -> 均衡去冗余 -> 激进裁剪块）
 */
export const COMPRESSION_PRESETS = {
  conservative: {
    id: 'conservative',
    label: '保守档',
    summary: '仅清理空白标点与客套语，零结构改写，100% 保持原句式',
    dedupThreshold: 0.9,
    fewshotKeep: 3,
    enabledMap: {
      'whitespace-punctuation': true,
      'filler-words': true,
      'phrase-compress': false,
      'dedup-sentences': false,
      'json-compact': false,
      'fewshot-prune': false,
      'cache-friendly': true,
    },
  },
  balanced: {
    id: 'balanced',
    label: '均衡档（推荐）',
    summary: '增加等价句式精简与 2-gram Jaccard 重复句合并，兼顾压缩率与高实体保留率',
    dedupThreshold: 0.72,
    fewshotKeep: 2,
    enabledMap: {
      'whitespace-punctuation': true,
      'filler-words': true,
      'phrase-compress': true,
      'dedup-sentences': true,
      'json-compact': false,
      'fewshot-prune': false,
      'cache-friendly': true,
    },
  },
  aggressive: {
    id: 'aggressive',
    label: '激进档（含删示例）',
    summary: '开启紧凑 JSON 格式化与 Few-Shot 精简（保留 1 个），追求极致压缩率并触发高风险守护',
    dedupThreshold: 0.65,
    fewshotKeep: 1,
    enabledMap: {
      'whitespace-punctuation': true,
      'filler-words': true,
      'phrase-compress': true,
      'dedup-sentences': true,
      'json-compact': true,
      'fewshot-prune': true,
      'cache-friendly': true,
    },
  },
};

/**
 * 执行完整提示词优化流水线，并统计每条规则独立节省的 OpenAI Token 数与耗时
 * @param {string} text
 * @param {{
 *   enabledMap?: Record<string, boolean>,
 *   dedupThreshold?: number,
 *   fillers?: string[],
 *   fewshotKeep?: number,
 *   phraseMappings?: Array<{ from: string, to: string, isAscii?: boolean }>,
 * }} [options]
 */
export function runOptimizationPipeline(text, options = {}) {
  const originalText = text || '';
  const enabledMap = options.enabledMap || {};
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  let currentText = originalText;
  const ruleReports = [];
  const warnings = [];
  let cacheDiagnostic = null;

  for (const rule of ALL_RULES) {
    const enabled =
      typeof enabledMap[rule.id] === 'boolean' ? enabledMap[rule.id] : rule.defaultEnabled;

    if (!enabled) {
      ruleReports.push({
        id: rule.id,
        name: rule.name,
        enabled: false,
        riskLevel: rule.riskLevel,
        savedTokens: 0,
        changeCount: 0,
        changes: [],
      });
      continue;
    }

    const beforeTokens = countOpenAITokens(currentText);
    const result = rule.apply(currentText, options);
    const nextText = typeof result.text === 'string' ? result.text : currentText;
    const afterTokens = countOpenAITokens(nextText);
    const savedTokens = Math.max(0, beforeTokens - afterTokens);

    if (rule.id === 'cache-friendly' && result.diagnostics) {
      cacheDiagnostic = result.diagnostics;
    }
    if (result.warning) {
      warnings.push(result.warning);
    }

    currentText = nextText;
    ruleReports.push({
      id: rule.id,
      name: rule.name,
      enabled: true,
      riskLevel: rule.riskLevel,
      savedTokens,
      changeCount: Array.isArray(result.changes) ? result.changes.length : 0,
      changes: result.changes || [],
      warning: result.warning || null,
    });
  }

  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    originalText,
    optimizedText: currentText,
    ruleReports,
    cacheDiagnostic,
    warnings,
    elapsedMs: Number(Math.max(0, endMs - startMs).toFixed(2)),
  };
}
