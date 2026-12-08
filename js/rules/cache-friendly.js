/**
 * 规则 5：缓存友好性检查（只做分析与建议，绝不自动改写用户提示词）
 * 原理：大模型前缀提示缓存（Prompt Caching）要求共享的固定前缀完全一致。
 *       若 {{变量}} 等动态输入出现在提示词靠前位置，后续静态规则也会失去缓存复用机会。
 */

export const cacheFriendlyRule = {
  id: 'cache-friendly',
  name: '缓存友好性检查（只检不改）',
  description: '检测 {{变量}} 占位符是否出现在提示词前部；若过早出现，提示“固定内容放前、变化内容放后”以提升缓存命中',
  defaultEnabled: true,
  riskLevel: 'info',

  /**
   * @param {string} text
   */
  apply(text) {
    if (!text) {
      return {
        text: '',
        changes: [],
        diagnostics: {
          status: 'none',
          variables: [],
          earlyVariables: [],
          firstRatioPct: null,
          message: '请输入提示词以检查缓存前缀结构。',
          suggestion: '',
        },
      };
    }

    const matches = Array.from(text.matchAll(/\{\{[^{}]+\}\}/g));
    if (matches.length === 0) {
      return {
        text,
        changes: [],
        diagnostics: {
          status: 'none',
          variables: [],
          earlyVariables: [],
          firstRatioPct: null,
          message: '未检测到 {{变量}} 占位符；纯静态提示词非常适合整段复用前缀缓存。',
          suggestion: '如需注入用户输入，建议继续将其附在末尾。',
        },
      };
    }

    const len = text.length;
    const variables = matches.map((m) => ({
      name: m[0],
      index: m.index,
      ratioPct: Math.round((m.index / Math.max(1, len)) * 100),
    }));

    const first = variables[0];
    const trailingStaticChars = len - (first.index + first.name.length);
    const earlyVariables = variables.filter((v) => v.ratioPct < 55);

    if (earlyVariables.length > 0 && trailingStaticChars >= 50) {
      const varNames = Array.from(new Set(earlyVariables.map((v) => v.name))).join('、');
      return {
        text,
        changes: [],
        diagnostics: {
          status: 'warn',
          variables,
          earlyVariables,
          firstRatioPct: first.ratioPct,
          message: `检测到动态占位符 ${varNames} 出现在提示词前 ${first.ratioPct}% 处，其后方仍有 ${trailingStaticChars} 个字符的固定指令/规范。`,
          suggestion:
            '建议“固定内容放前、变化内容放后”：将角色定义、输出格式、约束规则与 Few-Shot 示例置顶，把 {{变量}} 移到提示词末尾，可显著提高各厂商 Prompt Caching 命中率。',
        },
      };
    }

    return {
      text,
      changes: [],
      diagnostics: {
        status: 'good',
        variables,
        earlyVariables: [],
        firstRatioPct: first.ratioPct,
        message: `前缀结构良好：首个动态变量 ${first.name} 位于全文约 ${first.ratioPct}% 处，前部固定指令利于缓存复用。`,
        suggestion: '保持当前“静前动后”结构即可最大化前缀缓存收益。',
      },
    };
  },
};
