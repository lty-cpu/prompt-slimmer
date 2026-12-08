/**
 * 规则：紧凑 JSON 代码块格式化（JSON Compaction）
 * 仅对语法严格合法的 ```json ... ``` 围栏代码块执行 JSON.stringify() 去除缩进与冗余换行；
 * 若代码块含注释、占位符或非法 JSON 语法，自动原样跳过，确保零破坏。
 */

const JSON_FENCE_RE = /```json[ \t]*\r?\n([\s\S]*?)```/gi;

export const jsonCompactRule = {
  id: 'json-compact',
  name: '紧凑 JSON 代码块格式化',
  description: '对语法合法的 ```json 代码块去除多余缩进与换行（语义 100% 等价，可显著减少结构化示例 Token）',
  defaultEnabled: false,
  riskLevel: 'medium',

  /**
   * @param {string} text
   */
  apply(text) {
    if (!text) return { text: '', changes: [] };

    const changes = [];
    const next = text.replace(JSON_FENCE_RE, (fullMatch, innerBody) => {
      const trimmed = String(innerBody || '').trim();
      if (!trimmed) return fullMatch;

      try {
        const parsed = JSON.parse(trimmed);
        const compacted = JSON.stringify(parsed);
        if (compacted.length >= trimmed.length) {
          return fullMatch;
        }
        const replacement = `\`\`\`json\n${compacted}\n\`\`\``;
        changes.push({
          ruleId: 'json-compact',
          description: '压缩合法 JSON 代码块空白缩进',
          before: fullMatch,
          after: replacement,
        });
        return replacement;
      } catch {
        // 含占位符或非标准 JSON 时静默跳过，绝不强改
        return fullMatch;
      }
    });

    return { text: next, changes };
  },
};
