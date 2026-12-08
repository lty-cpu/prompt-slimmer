/**
 * 规则引擎编排入口
 * 统一规范导出每条规则：{ id, name, description, defaultEnabled, riskLevel, apply(text, ctx) }
 */

import { countOpenAITokens } from '../tokenizer.js';
import { cacheFriendlyRule } from './cache-friendly.js';
import { dedupSentencesRule } from './dedup-sentences.js';
import { fewshotPruneRule } from './fewshot-prune.js';
import { fillerWordsRule } from './filler-words.js';
import { whitespacePunctuationRule } from './whitespace-punctuation.js';

export const ALL_RULES = [
  whitespacePunctuationRule,
  fillerWordsRule,
  dedupSentencesRule,
  fewshotPruneRule,
  cacheFriendlyRule,
];

/**
 * 执行完整提示词优化流水线，并统计每条规则独立节省的 OpenAI Token 数
 * @param {string} text
 * @param {{
 *   enabledMap?: Record<string, boolean>,
 *   dedupThreshold?: number,
 *   fillers?: string[],
 *   fewshotKeep?: number,
 * }} [options]
 */
export function runOptimizationPipeline(text, options = {}) {
  const originalText = text || '';
  const enabledMap = options.enabledMap || {};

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

  return {
    originalText,
    optimizedText: currentText,
    ruleReports,
    cacheDiagnostic,
    warnings,
  };
}
