/**
 * 质量守护模块（Quality Guard）
 * 自动核对优化后文本相比原文是否完整保留全部 {{变量}}、独立数字、URL 与代码块，
 * 并在开启高风险规则（如精简 Few-Shot 示例）时展示醒目提示。
 */

import { extractProtectedEntities } from './protected.js';

const CHECK_DEFINITIONS = [
  { key: 'variables', label: '{{变量}} 占位符' },
  { key: 'numbers', label: '数字与数值指标' },
  { key: 'urls', label: 'URL 链接' },
  { key: 'codeBlocks', label: '代码块 / 行内代码' },
];

/**
 * 比对优化前后关键受保护实体的保留情况
 * @param {string} originalText
 * @param {string} finalText
 * @param {{ fewshotEnabled?: boolean, pipelineWarnings?: string[] }} [options]
 * @returns {{
 *   passed: boolean,
 *   checks: Array<{ key: string, label: string, beforeCount: number, afterCount: number, missing: string[], passed: boolean }>,
 *   riskWarnings: string[],
 * }}
 */
export function runQualityGuard(originalText, finalText, options = {}) {
  const before = extractProtectedEntities(originalText || '');
  const after = extractProtectedEntities(finalText || '');

  const checks = CHECK_DEFINITIONS.map(({ key, label }) => {
    const beforeList = before[key] || [];
    const afterSet = new Set(after[key] || []);
    const missing = beforeList.filter((item) => !afterSet.has(item));

    return {
      key,
      label,
      beforeCount: beforeList.length,
      afterCount: (after[key] || []).length,
      missing,
      passed: missing.length === 0,
    };
  });

  const riskWarnings = [];
  if (options.fewshotEnabled) {
    riskWarnings.push(
      '高风险规则提醒：当前已开启“精简 Few-Shot 示例”。若删除了示例，可能削弱格式/风格示范效果，并导致示例内的数字校验未通过。',
    );
  }
  if (Array.isArray(options.pipelineWarnings)) {
    for (const w of options.pipelineWarnings) {
      if (w && !riskWarnings.includes(w)) {
        riskWarnings.push(w);
      }
    }
  }

  return {
    passed: checks.every((c) => c.passed),
    checks,
    riskWarnings,
  };
}
