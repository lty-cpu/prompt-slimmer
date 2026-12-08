/**
 * 规则：中英文句式精简等价替换（Phrase Compression）
 * 理论依据：Ma et al. (EMNLP 2026) 提出的零模型开销确定性语言学规则压缩
 * 原则：只替换语义严格等价的啰嗦功能表达，绝不删除否定/强约束词，且严格遵守保护区屏蔽。
 */

import { protectText, restoreText } from '../protected.js';

/**
 * 确定性等价精简映射表（按源短语长度降序排列）
 * @type {Array<{ from: string, to: string, isAscii?: boolean }>}
 */
export const DEFAULT_PHRASE_MAPPINGS = [
  // 中文啰嗦功能短语 -> 紧凑等价表达（保留否定与核心约束词）
  { from: '不要输出任何额外的解释说明文字', to: '不要输出额外解释' },
  { from: '不要包含任何额外的解释说明', to: '不要额外解释' },
  { from: '不要输出任何多余的解释文字', to: '不要输出多余解释' },
  { from: '以严格的 JSON 格式返回最终结果', to: '输出严格 JSON' },
  { from: '以 JSON 的形式返回最终结果', to: '输出 JSON' },
  { from: '请根据以下提供的信息进行', to: '根据以下信息' },
  { from: '按照以下给出的标准进行', to: '按以下标准' },
  { from: '按照以下标准进行', to: '按以下标准' },
  { from: '严格按照以下要求进行', to: '按以下要求' },
  { from: '需要特别注意的是，', to: '' },
  { from: '需要注意的是，', to: '' },
  { from: '与此同时，', to: '同时，' },
  { from: '在这个基础之上，', to: '在此基础上，' },
  { from: '在这种情况之下，', to: '此时，' },
  { from: '为了能够更好地', to: '为更好' },
  { from: '尽可能详细地', to: '详细' },
  { from: '对其进行全面的', to: '全面' },
  { from: '进行详细的分析和总结', to: '详细分析总结' },
  { from: '并进行总结', to: '并总结' },

  // 英文啰嗦功能短语 -> 紧凑等价表达
  { from: 'due to the fact that', to: 'because', isAscii: true },
  { from: 'for the purpose of', to: 'for', isAscii: true },
  { from: 'at this point in time', to: 'now', isAscii: true },
  { from: 'in the event that', to: 'if', isAscii: true },
  { from: 'a large number of', to: 'many', isAscii: true },
  { from: 'with regard to', to: 'regarding', isAscii: true },
  { from: 'in relation to', to: 'about', isAscii: true },
  { from: 'as a matter of fact,', to: '', isAscii: true },
  { from: 'it is important that you', to: '', isAscii: true },
  { from: 'make sure that you', to: 'ensure you', isAscii: true },
  { from: 'in order to', to: 'to', isAscii: true },
  { from: 'prior to', to: 'before', isAscii: true },
  { from: 'subsequent to', to: 'after', isAscii: true },
  { from: 'utilize', to: 'use', isAscii: true },
];

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const phraseCompressRule = {
  id: 'phrase-compress',
  name: '句式精简等价替换',
  description: '将“按照以下标准进行 / in order to / due to the fact that”等啰嗦表达替换为语义等价的紧凑短语，保留全部约束与保护区',
  defaultEnabled: true,
  riskLevel: 'low',

  /**
   * @param {string} text
   * @param {{ phraseMappings?: Array<{ from: string, to: string, isAscii?: boolean }> }} [ctx]
   */
  apply(text, ctx = {}) {
    if (!text) return { text: '', changes: [] };

    const mappings = Array.isArray(ctx.phraseMappings)
      ? ctx.phraseMappings
      : DEFAULT_PHRASE_MAPPINGS;
    const sorted = mappings
      .filter((m) => m && typeof m.from === 'string' && m.from.length >= 2)
      .slice()
      .sort((a, b) => b.from.length - a.from.length);

    const { maskedText, spans } = protectText(text);
    let current = maskedText;
    const changes = [];

    for (const item of sorted) {
      const escaped = escapeRegExp(item.from);
      const pattern = item.isAscii
        ? new RegExp(`\\b${escaped}\\b`, 'gi')
        : new RegExp(escaped, 'g');

      current = current.replace(pattern, (match) => {
        // 英文句首首字母大小写保持自然
        let replacement = item.to;
        if (item.isAscii && replacement && /^[A-Z]/.test(match)) {
          replacement = replacement[0].toUpperCase() + replacement.slice(1);
        }
        changes.push({
          ruleId: 'phrase-compress',
          description: '精简啰嗦功能短语',
          before: match,
          after: replacement,
        });
        return replacement;
      });
    }

    current = current
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/^[ \t]+/gm, (m) => (m.length > 2 ? '  ' : m))
      .trim();

    return {
      text: restoreText(current, spans),
      changes,
    };
  },
};
