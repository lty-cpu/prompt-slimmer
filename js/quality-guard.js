/**
 * 质量守护模块（Quality Guard + 实体与约束保留率 EPR）
 * 理论支撑：Łajewska et al. (Findings of EMNLP 2025) 细粒度信息保留评测维度
 * 自动核对优化后文本相比原文是否保留全部：
 *   1) {{变量}}  2) 独立数字  3) URL  4) 代码块（支持合法 JSON 语义等价）
 *   5) 强约束否定/限定词  6) 技术标识符
 */

import { canonicalizeCodeBlock, extractProtectedEntities } from './protected.js';

const CHECK_DEFINITIONS = [
  { key: 'variables', label: '{{变量}} 占位符' },
  { key: 'numbers', label: '数字与数值指标' },
  { key: 'urls', label: 'URL 链接' },
  { key: 'codeBlocks', label: '代码块 / 行内代码' },
  { key: 'constraints', label: '强约束与否定词' },
  { key: 'identifiers', label: '技术标识符 / 协议码' },
];

/**
 * 比对优化前后 6 类受保护实体的保留情况并计算综合 EPR（Entity & Constraint Preservation Rate）
 * @param {string} originalText
 * @param {string} finalText
 * @param {{ fewshotEnabled?: boolean, jsonCompactEnabled?: boolean, pipelineWarnings?: string[] }} [options]
 */
export function runQualityGuard(originalText, finalText, options = {}) {
  const before = extractProtectedEntities(originalText || '');
  const after = extractProtectedEntities(finalText || '');

  let totalBefore = 0;
  let totalRetained = 0;

  const checks = CHECK_DEFINITIONS.map(({ key, label }) => {
    const beforeList = before[key] || [];
    const afterList = after[key] || [];

    const afterSet =
      key === 'codeBlocks'
        ? new Set(afterList.map(canonicalizeCodeBlock))
        : new Set(afterList);

    const missing = beforeList.filter((item) => {
      const target = key === 'codeBlocks' ? canonicalizeCodeBlock(item) : item;
      return !afterSet.has(target);
    });

    totalBefore += beforeList.length;
    totalRetained += beforeList.length - missing.length;

    return {
      key,
      label,
      beforeCount: beforeList.length,
      afterCount: afterList.length,
      missing,
      passed: missing.length === 0,
    };
  });

  const eprPercent =
    totalBefore > 0 ? Number(((totalRetained / totalBefore) * 100).toFixed(1)) : 100.0;

  const riskWarnings = [];
  if (options.fewshotEnabled) {
    riskWarnings.push(
      '高风险规则提醒：当前已开启“精简 Few-Shot 示例”。若裁剪了示例，可能削弱格式/风格示范效果，并导致示例内的数字或标识符缺失。',
    );
  }
  if (options.jsonCompactEnabled) {
    riskWarnings.push(
      '结构化压缩说明：已开启“紧凑 JSON 代码块格式化”，质量守护已按 JSON.parse() 语义等价校验键值完整性。',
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
    eprPercent,
    totalBefore,
    totalRetained,
    checks,
    riskWarnings,
  };
}
