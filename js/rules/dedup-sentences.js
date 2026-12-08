/**
 * 规则 2：合并重复句子（完全重复 + 基于字符 n-gram Jaccard 相似度的近似重复）
 * 安全保护：若候选待删句子包含已保留句子中不存在的保护区实体（如不同数字、变量、URL、引号词或代码），一律拒绝合并。
 */

import { findSentinelIds, protectText, restoreText } from '../protected.js';

/**
 * 规范化句子内容用于相似度比较，剔除空白与常见标点
 * @param {string} s
 * @returns {string}
 */
function normalizeForSimilarity(s) {
  return s
    .toLowerCase()
    .replace(/[\s，。！？；：、“”‘’「」『』（）()【】\[\],.!?;:'"`~\-—…]/g, '');
}

/**
 * 提取字符级 n-gram 集合（默认 2-gram，对中英文混合场景稳定且直观）
 * @param {string} text
 * @param {number} [n=2]
 * @returns {Set<string>}
 */
export function buildCharNgrams(text, n = 2) {
  const norm = normalizeForSimilarity(text);
  const grams = new Set();
  if (!norm) return grams;
  if (norm.length <= n) {
    grams.add(norm);
    return grams;
  }
  for (let i = 0; i <= norm.length - n; i += 1) {
    grams.add(norm.slice(i, i + n));
  }
  return grams;
}

/**
 * 计算两个字符串字符 n-gram 的 Jaccard 相似度（0 ~ 1）
 * @param {string} a
 * @param {string} b
 * @param {number} [n=2]
 * @returns {number}
 */
export function jaccardSimilarity(a, b, n = 2) {
  const setA = buildCharNgrams(a, n);
  const setB = buildCharNgrams(b, n);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * 从带哨兵占位符的行内拆分句子，注意保留列表前缀序号（例如 "1. ..."）不被误拆
 * @param {string} maskedLine
 * @returns {string[]}
 */
function splitMaskedLineIntoSentences(maskedLine) {
  if (!maskedLine.trim()) return [];
  const sentences = [];
  let buffer = '';
  const listPrefixMatch = maskedLine.match(/^(\s*(?:[-*+]|\uE000P\d+\uE001\.)\s+)/);
  let startIdx = 0;
  if (listPrefixMatch) {
    buffer = listPrefixMatch[1];
    startIdx = listPrefixMatch[1].length;
  }

  for (let i = startIdx; i < maskedLine.length; i += 1) {
    const ch = maskedLine[i];
    buffer += ch;
    const isCjkEnd = /[。！？；]/.test(ch);
    const isAsciiEnd =
      /[.!?]/.test(ch) &&
      (i === maskedLine.length - 1 || /\s/.test(maskedLine[i + 1]));

    if (isCjkEnd || isAsciiEnd) {
      // 将紧随其后的连续空白一并归并或单独处理，避免句间空格残留
      while (i + 1 < maskedLine.length && /[。！？；.!?]/.test(maskedLine[i + 1])) {
        i += 1;
        buffer += maskedLine[i];
      }
      sentences.push(buffer);
      buffer = '';
    }
  }

  if (buffer.trim()) {
    sentences.push(buffer);
  }
  return sentences;
}

/**
 * 提取句子中全部保护区原始字符串集合，用于合并前做差异检查
 */
function getProtectedOriginalsSet(maskedSentence, spans) {
  const ids = findSentinelIds(maskedSentence);
  const set = new Set();
  for (const id of ids) {
    if (spans[id]) set.add(spans[id].original);
  }
  return set;
}

export const dedupSentencesRule = {
  id: 'dedup-sentences',
  name: '合并重复与近似重复句子',
  description: '自动去除完全重复句，并基于字符 2-gram Jaccard 相似度合并表达高度重合的冗余句子',
  defaultEnabled: true,
  riskLevel: 'low',

  /**
   * @param {string} text
   * @param {{ dedupThreshold?: number }} [ctx]
   */
  apply(text, ctx = {}) {
    if (!text) return { text: '', changes: [] };

    const threshold = Math.min(1, Math.max(0.5, Number(ctx.dedupThreshold ?? 0.72)));
    const { maskedText, spans } = protectText(text);
    const lines = maskedText.replace(/\r\n?/g, '\n').split('\n');

    /** @type {Array<{ restored: string, norm: string, protectedSet: Set<string> }>} */
    const keptSentences = [];
    const changes = [];
    const rebuiltLines = [];

    for (const line of lines) {
      // 空行保留作为段落边界
      if (!line.trim()) {
        rebuiltLines.push('');
        continue;
      }

      // 纯 Markdown 标题或分隔线直接保留，不参与句子去重
      if (/^\s*#{1,6}\s+/.test(line) || /^\s*[-*_]{3,}\s*$/.test(line)) {
        rebuiltLines.push(line);
        continue;
      }

      const rawSentences = splitMaskedLineIntoSentences(line);
      const keptPartsOnLine = [];

      for (const maskedSentence of rawSentences) {
        const trimmedMasked = maskedSentence.trim();
        if (!trimmedMasked) continue;

        const restoredSentence = restoreText(trimmedMasked, spans);
        const norm = normalizeForSimilarity(restoredSentence);
        const protectedSet = getProtectedOriginalsSet(trimmedMasked, spans);

        // 极短片段（如仅列表序号或低于 4 个有效字符）不去重，避免误伤结构标签
        if (norm.length < 4) {
          keptPartsOnLine.push(trimmedMasked);
          continue;
        }

        let duplicateOf = null;
        let maxSim = 0;

        for (const kept of keptSentences) {
          const isExact = kept.norm === norm;
          const sim = isExact ? 1.0 : jaccardSimilarity(restoredSentence, kept.restored, 2);
          if (sim >= threshold) {
            // 保护区一致性门控：若待删句含有已保留句中所没有的任何保护区实体，禁止合并
            let hasUniqueProtected = false;
            for (const entity of protectedSet) {
              if (!kept.protectedSet.has(entity)) {
                hasUniqueProtected = true;
                break;
              }
            }
            if (!hasUniqueProtected && sim >= maxSim) {
              maxSim = sim;
              duplicateOf = kept.restored;
              if (isExact) break;
            }
          }
        }

        if (duplicateOf) {
          changes.push({
            ruleId: 'dedup-sentences',
            description:
              maxSim === 1
                ? '删除完全重复句子'
                : `合并近似重复句（Jaccard=${(maxSim * 100).toFixed(0)}%）`,
            before: restoredSentence,
            after: '',
            similarity: maxSim,
            matchedWith: duplicateOf,
          });
        } else {
          keptSentences.push({ restored: restoredSentence, norm, protectedSet });
          keptPartsOnLine.push(trimmedMasked);
        }
      }

      if (keptPartsOnLine.length > 0) {
        const joiner = keptPartsOnLine.every((s) => /^[\x00-\x7F\uE000-\uE001\s]+$/.test(s))
          ? ' '
          : '';
        rebuiltLines.push(
          keptPartsOnLine
            .map((s, idx) => (idx === 0 ? s : s))
            .join(joiner)
            .replace(/([。！？；.!?\uE001])(?=[^\s，。！？；,.!?])/g, (m, p1) =>
              /[A-Za-z0-9]/.test(p1) ? `${p1} ` : m,
            ),
        );
      }
    }

    const joined = rebuiltLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return {
      text: restoreText(joined, spans),
      changes,
    };
  },
};
