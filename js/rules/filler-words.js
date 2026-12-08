/**
 * 规则 3：删除客套话与填充语
 * 中英文词表支持通过 ctx.fillers 自定义增删，并在保护区外执行匹配清理
 */

import { protectText, restoreText } from '../protected.js';

export const DEFAULT_FILLERS = [
  // 中文长短语优先（避免半截匹配）
  '非常感谢您的耐心解答和配合',
  '非常感谢你的帮助',
  '非常感谢您的配合',
  '谢谢你的耐心帮助',
  '请你务必仔细阅读以下要求并严格执行',
  '麻烦你帮我仔细看一下',
  '麻烦您帮我',
  '请问您可以帮我',
  '请问你能帮我',
  '能否请你帮我',
  '劳驾你帮我',
  '非常感谢',
  '多谢配合',
  '万分感谢',
  '谢谢！',
  '谢谢你',
  '你好，',
  '您好，',
  '麻烦你',
  '麻烦您',
  '拜托了',
  '请务必注意',
  // 英文礼貌套话与填充短语
  'Thank you very much in advance for your help',
  'Thank you in advance for your assistance',
  'Please feel free to let me know if you need anything else',
  'I would really appreciate it if you could',
  'I would greatly appreciate your help with',
  'Thank you so much for your time and help',
  'Could you please kindly help me to',
  'Could you please kindly',
  'Please kindly help me',
  'Thank you in advance',
  'Thanks in advance',
  'Thank you very much',
  'If you do not mind',
  'Please note that it is very important that',
  'Please kindly note that',
  'Kindly note that',
  'As an AI language model',
];

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiPhrase(str) {
  return /^[\x20-\x7E]+$/.test(str);
}

export const fillerWordsRule = {
  id: 'filler-words',
  name: '删除客套话与填充语',
  description: '移除“非常感谢 / 麻烦你 / Could you please kindly”等无实质指令意义的礼貌填充语（词表可自定义）',
  defaultEnabled: true,
  riskLevel: 'low',

  /**
   * @param {string} text
   * @param {{ fillers?: string[] }} [ctx]
   */
  apply(text, ctx = {}) {
    if (!text) return { text: '', changes: [] };

    const rawFillers = Array.isArray(ctx.fillers) ? ctx.fillers : DEFAULT_FILLERS;
    const fillers = Array.from(
      new Set(rawFillers.map((s) => String(s || '').trim()).filter((s) => s.length >= 2)),
    ).sort((a, b) => b.length - a.length);

    if (fillers.length === 0) {
      return { text, changes: [] };
    }

    const { maskedText, spans } = protectText(text);
    let current = maskedText;
    const changes = [];

    for (const phrase of fillers) {
      const escaped = escapeRegExp(phrase);
      const pattern = isAsciiPhrase(phrase)
        ? new RegExp(`(^|(?<=[\\s，。！？；：,.!?\\n]))${escaped}(?:\\s*[,:;!]?\\s*)`, 'gi')
        : new RegExp(`${escaped}(?:[，,、：:！!]\\s*|\\s*)`, 'g');

      current = current.replace(pattern, (match) => {
        const cleanedMatch = match.trim();
        if (!cleanedMatch) return match;
        changes.push({
          ruleId: 'filler-words',
          description: '移除礼貌客套或填充短语',
          before: cleanedMatch,
          after: '',
        });
        // 若匹配开头就是文本起点或紧随换行，删除后不留多余空格
        return ' ';
      });
    }

    // 清理删除短语后遗留的孤立标点与行首空格
    current = current
      .replace(/^[ \t，,;；、]+/gm, '')
      .replace(/([。！？.!?])[ \t]*[，,、；;]+/g, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      text: restoreText(current, spans),
      changes,
    };
  },
};
