/**
 * 纯本地文本信息密度与冗余度诊断模块（零小模型推理开销）
 * 灵感来源：Selective Context (EMNLP 2023) 的信息量视角 + 确定性统计文本分析特征
 * 计算维度：
 *   1) 归一化字符香农熵（Normalized Shannon Entropy）
 *   2) 实词/非虚词占比（Content Density）
 *   3) 跨句最大 2-gram Jaccard 重叠度（Redundancy Overlap）
 */

import { jaccardSimilarity } from './rules/dedup-sentences.js';

const STOP_WORDS_ZH_SINGLE = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '个', '上', '也', '很',
  '到', '说', '要', '去', '你', '您', '会', '着', '看', '好', '这', '那', '请', '吗', '呢', '吧',
  '啊', '呀', '哦', '帮', '给', '把', '被', '让', '向', '对',
]);

const STOP_WORDS_ZH_PHRASES = [
  '非常', '感谢', '麻烦', '帮忙', '帮我', '帮助', '耐心', '配合', '一下', '可以', '能够', '进行',
  '相关', '以及', '同时', '此外', '并且', '而且', '或者', '因为', '所以', '如果', '你好', '您好',
  '谢谢', '务必', '仔细', '希望', '请问', '拜托', '多谢', '万分', '注意',
];

const STOP_WORDS_EN = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'for', 'to', 'of', 'in', 'on', 'at',
  'by', 'with', 'about', 'as', 'into', 'like', 'through', 'after', 'over', 'between', 'out',
  'please', 'kindly', 'thank', 'thanks', 'you', 'your', 'me', 'my', 'i', 'we', 'it', 'this',
  'that', 'these', 'those', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'would', 'could',
  'should', 'very', 'really', 'just', 'actually', 'basically', 'help',
]);

/**
 * 计算归一化字符香农熵（0 ~ 1）
 * @param {string} sentence
 * @returns {number}
 */
export function computeNormalizedEntropy(sentence) {
  const cleaned = (sentence || '').replace(/\s+/g, '');
  const len = cleaned.length;
  if (len <= 1) return 0;

  const freq = new Map();
  for (const ch of cleaned) {
    freq.set(ch, (freq.get(ch) || 0) + 1);
  }
  if (freq.size <= 1) return 0;

  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  const maxEntropy = Math.log2(len);
  return maxEntropy > 0 ? Math.min(1, entropy / maxEntropy) : 0;
}

/**
 * 计算句子的实词/非虚词密度（0 ~ 1）
 * 中文先匹配常见二字虚词/客套短语，再按单字虚词判定，避免切碎二字客套词导致漏检
 * @param {string} sentence
 * @returns {number}
 */
export function computeContentRatio(sentence) {
  const s = sentence || '';
  let totalUnits = 0;
  let contentUnits = 0;

  // 先识别连续英文/数字词，中文段则做二字虚词优先扫描
  const segments = s.match(/[A-Za-z0-9_]+|[\u4E00-\u9FFF]+/g) || [];
  for (const seg of segments) {
    if (/^[A-Za-z0-9_]+$/.test(seg)) {
      totalUnits += 1;
      if (!STOP_WORDS_EN.has(seg.toLowerCase())) contentUnits += 1;
      continue;
    }

    let i = 0;
    while (i < seg.length) {
      const two = seg.slice(i, i + 2);
      if (two.length === 2 && STOP_WORDS_ZH_PHRASES.includes(two)) {
        totalUnits += 2;
        i += 2;
      } else {
        totalUnits += 1;
        if (!STOP_WORDS_ZH_SINGLE.has(seg[i])) contentUnits += 1;
        i += 1;
      }
    }
  }

  return totalUnits === 0 ? 0 : contentUnits / totalUnits;
}

/**
 * 切分正文句子（忽略围栏代码块与纯标题行）
 * @param {string} text
 * @returns {string[]}
 */
function extractAnalyzableSentences(text) {
  const stripped = (text || '').replace(/```[\s\S]*?```/g, '\n');
  const lines = stripped.split(/\r?\n/);
  const sentences = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^#{1,6}\s+/.test(line) || /^[-*_]{3,}$/.test(line)) continue;
    const parts = line
      .split(/(?<=[。！？；.!?])/)
      .map((s) => s.trim())
      .filter((s) => s.replace(/[\s\p{P}]/gu, '').length >= 6);
    sentences.push(...parts);
  }
  return sentences;
}

/**
 * 分析整段提示词的信息密度，返回平均得分与 Top 3 低密度/高冗余待审句
 * @param {string} text
 */
export function analyzeInfoDensity(text) {
  const sentences = extractAnalyzableSentences(text);
  if (sentences.length === 0) {
    return {
      totalSentences: 0,
      avgDensityScore: 0,
      avgEntropy: 0,
      avgContentRatio: 0,
      flaggedSentences: [],
    };
  }

  const items = sentences.map((sentence, idx) => {
    const entropy = computeNormalizedEntropy(sentence);
    const contentRatio = computeContentRatio(sentence);

    let maxOverlap = 0;
    for (let j = 0; j < sentences.length; j += 1) {
      if (j === idx) continue;
      const sim = jaccardSimilarity(sentence, sentences[j], 2);
      if (sim > maxOverlap) maxOverlap = sim;
    }

    // 综合信息密度评分（0~100）：熵权重 0.35 + 实词密度 0.45 + 独特性(1-最大重叠) 0.20
    const rawScore = (entropy * 0.35 + contentRatio * 0.45 + (1 - maxOverlap) * 0.2) * 100;
    const densityScore = Math.round(Math.max(0, Math.min(100, rawScore)));

    const reasons = [];
    if (maxOverlap >= 0.45) reasons.push(`与其他句 2-gram 重叠 ${(maxOverlap * 100).toFixed(0)}%`);
    if (contentRatio < 0.62) reasons.push(`虚词/客套占比偏高（实词率 ${(contentRatio * 100).toFixed(0)}%）`);
    if (entropy < 0.78) reasons.push(`字符信息熵偏低（${entropy.toFixed(2)}）`);

    return {
      index: idx + 1,
      sentence,
      entropy,
      contentRatio,
      maxOverlap,
      densityScore,
      reasons,
    };
  });

  const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  const flaggedSentences = items
    .filter((it) => it.densityScore < 74 || it.reasons.length > 0)
    .sort((a, b) => a.densityScore - b.densityScore)
    .slice(0, 3);

  return {
    totalSentences: items.length,
    avgDensityScore: Math.round(avg(items.map((x) => x.densityScore))),
    avgEntropy: Number(avg(items.map((x) => x.entropy)).toFixed(2)),
    avgContentRatio: Math.round(avg(items.map((x) => x.contentRatio)) * 100),
    flaggedSentences,
  };
}
