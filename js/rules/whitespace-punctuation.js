/**
 * 规则 1：清理多余空白、空行与重复标点
 * 遵守保护区：代码块、行内代码、引号内文字、{{变量}}、数字与 URL 均不会被改动
 */

import { protectText, restoreText } from '../protected.js';

export const whitespacePunctuationRule = {
  id: 'whitespace-punctuation',
  name: '空白与重复标点清理',
  description: '清除行尾空格、连续多余空行、词间多余空格及重复标点（保留正常省略号与保护区）',
  defaultEnabled: true,
  riskLevel: 'low',

  /**
   * @param {string} text
   * @returns {{ text: string, changes: Array<{ ruleId: string, description: string, before: string, after: string }> }}
   */
  apply(text) {
    if (!text) return { text: '', changes: [] };

    const { maskedText, spans } = protectText(text);
    let current = maskedText.replace(/\r\n?/g, '\n');
    const changes = [];

    const record = (description, before, after) => {
      if (before !== after) {
        changes.push({
          ruleId: 'whitespace-punctuation',
          description,
          before: before.slice(0, 60),
          after: after.slice(0, 60),
        });
      }
    };

    // 1. 删除每行末尾多余空白
    const afterTrailing = current.replace(/[ \t]+\n/g, '\n');
    if (afterTrailing !== current) {
      record('清理行尾空白', '行尾含多余空格/制表符', '已去除行尾空白');
      current = afterTrailing;
    }

    // 2. 合并非列表行内多余连续空格与制表符，保留普通列表前的缩进语义
    const afterSpaces = current
      .split('\n')
      .map((line) => {
        const listMatch = line.match(/^([ \t]{0,2}(?:[-*+]|\uE000P\d+\uE001\.)\s+)(.*)$/);
        if (listMatch) {
          return listMatch[1] + listMatch[2].replace(/[ \t]{2,}/g, ' ').trimEnd();
        }
        return line.replace(/^[ \t]+/, '').replace(/[ \t]{2,}/g, ' ');
      })
      .join('\n');
    if (afterSpaces !== current) {
      record('合并多余横向空格', '连续空格/制表符', '单空格');
      current = afterSpaces;
    }

    // 3. 将 3 个及以上连续换行折叠为 1 个空行（即 \n\n），并清理首尾空行
    const afterBlankLines = current.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
    if (afterBlankLines !== current) {
      record('压缩多余空行', '多个连续空行或首尾空行', '最多保留 1 个段落空行');
      current = afterBlankLines;
    }

    // 4. 清理重复标点（保留三点英文省略号 ... 与中文双连省略号 ……）
    const punctReplacements = [
      { re: /！{2,}/g, rep: '！', label: '重复中文感叹号' },
      { re: /？{2,}/g, rep: '？', label: '重复中文问号' },
      { re: /。{2,}/g, rep: '。', label: '重复中文句号' },
      { re: /，{2,}/g, rep: '，', label: '重复中文逗号' },
      { re: /；{2,}/g, rep: '；', label: '重复中文分号' },
      { re: /、{2,}/g, rep: '、', label: '重复中文顿号' },
      { re: /!{2,}/g, rep: '!', label: '重复英文感叹号' },
      { re: /\?{2,}/g, rep: '?', label: '重复英文问号' },
      { re: /,{2,}/g, rep: ',', label: '重复英文逗号' },
      { re: /;{2,}/g, rep: ';', label: '重复英文分号' },
      { re: /~{2,}|～{2,}/g, rep: '～', label: '重复波浪号' },
      { re: /\.{4,}/g, rep: '...', label: '超长英文省略点' },
    ];

    for (const item of punctReplacements) {
      current = current.replace(item.re, (match) => {
        record(`压缩${item.label}`, match, item.rep);
        return item.rep;
      });
    }

    const restored = restoreText(current, spans);
    return { text: restored, changes };
  },
};
