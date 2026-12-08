/**
 * 保护区扫描、占位替换与 6 类关键实体/约束提取模块
 * 理论支撑：Łajewska et al. (Findings of EMNLP 2025) 信息与实体保留评测框架
 * 保护区包括：代码块（围栏与行内）、URL、{{变量}}、引号内文字、复合技术标识符、独立数字
 */

const SENTINEL_START = '\uE000P';
const SENTINEL_END = '\uE001';
const SENTINEL_REGEX = /\uE000P(\d+)\uE001/g;

// 按优先级从高到低匹配，防止代码块/URL/引号内部片段被拆分
const PROTECTED_PATTERN = new RegExp(
  [
    '```[\\s\\S]*?```', // 1. Markdown 围栏代码块
    '`[^`\\r\\n]+`', // 2. 行内代码
    'https?:\\/\\/[^\\s<>"\'）)，。；！？\\]】}]+', // 3. HTTP/HTTPS URL
    '\\{\\{[^{}]+\\}\\}', // 4. 双花括号模板变量
    '"[^"\\r\\n]+"', // 5. 英文双引号内容
    '“[^”\\r\\n]+”', // 6. 中文双引号内容
    '「[^」\\r\\n]+」', // 7. 中文直角引号内容
    '\\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\\b', // 8. snake_case 技术标识符
    '\\b[a-z]+[A-Z][A-Za-z0-9]*\\b', // 9. camelCase 技术标识符
    '\\b[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+\\b', // 10. 复合大写规范代号（如 OWASP-TOP10）
    '(?<![A-Za-z_\\d])\\d+(?:[.,:/-]\\d+)*%?(?![A-Za-z_\\d])', // 11. 独立数字/小数/百分比/版本数字
  ].join('|'),
  'g',
);

const CONSTRAINT_PATTERNS = [
  /不得|禁止|严禁|必须|不可|不要|不能|仅输出|只输出|严格遵循|严格控制/g,
  /\b(?:MUST\s+NOT|DO\s+NOT|NEVER|STRICTLY|MUST|ONLY|ALWAYS)\b/gi,
];

const IDENTIFIER_PATTERN =
  /\b(?:[a-z][a-z0-9]*(?:_[a-z0-9]+)+|[a-z]+[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+|HTTP\s+\d{3}|P[0-3]|SQL|JSON|YAML|CSV|SLA|API)\b/g;

/**
 * 将文本中的所有保护区替换为 Unicode 私有区哨兵占位符
 * @param {string} text
 * @returns {{ maskedText: string, spans: Array<{ id: number, sentinel: string, original: string }> }}
 */
export function protectText(text) {
  if (!text) {
    return { maskedText: '', spans: [] };
  }

  const spans = [];
  const maskedText = text.replace(PROTECTED_PATTERN, (match) => {
    const id = spans.length;
    const sentinel = `${SENTINEL_START}${id}${SENTINEL_END}`;
    spans.push({ id, sentinel, original: match });
    return sentinel;
  });

  return { maskedText, spans };
}

/**
 * 将经过规则改写的文本中的哨兵还原为原始受保护内容
 * @param {string} maskedText
 * @param {Array<{ id: number, original: string }>} spans
 * @returns {string}
 */
export function restoreText(maskedText, spans) {
  if (!maskedText || !spans || spans.length === 0) {
    return maskedText || '';
  }

  return maskedText.replace(SENTINEL_REGEX, (full, idStr) => {
    const idx = Number(idStr);
    return spans[idx] ? spans[idx].original : full;
  });
}

/**
 * 提取一段文本中包含的哨兵 ID 列表
 * @param {string} maskedText
 * @returns {number[]}
 */
export function findSentinelIds(maskedText) {
  if (!maskedText) return [];
  const ids = [];
  const re = new RegExp(SENTINEL_REGEX.source, 'g');
  let match;
  while ((match = re.exec(maskedText)) !== null) {
    ids.push(Number(match[1]));
  }
  return ids;
}

/**
 * 将合法的 ```json 代码块规范化为紧凑 JSON 语义签名，用于质量守护等价比对
 * 非 JSON 代码块返回原文
 * @param {string} block
 * @returns {string}
 */
export function canonicalizeCodeBlock(block) {
  if (!block) return '';
  const m = block.match(/^```json[ \t]*\r?\n([\s\S]*?)```$/i);
  if (!m) return block;
  try {
    return `\`\`\`json\n${JSON.stringify(JSON.parse(m[1].trim()))}\n\`\`\``;
  } catch {
    return block;
  }
}

/**
 * 从原始文本提取 6 类需质量守护校验的关键实体与强约束词（去重有序）
 * 剥离顺序：代码块 -> URL -> {{变量}} -> 强约束词 / 技术标识符 / 独立数字
 * @param {string} text
 * @returns {{
 *   variables: string[],
 *   numbers: string[],
 *   urls: string[],
 *   codeBlocks: string[],
 *   constraints: string[],
 *   identifiers: string[],
 * }}
 */
export function extractProtectedEntities(text) {
  if (!text) {
    return {
      variables: [],
      numbers: [],
      urls: [],
      codeBlocks: [],
      constraints: [],
      identifiers: [],
    };
  }

  const unique = (arr) => Array.from(new Set(arr));

  // 1. 提取围栏代码块与行内代码
  const codeBlocks = [];
  let remainder = text.replace(/```[\s\S]*?```|`[^`\r\n]+`/g, (m) => {
    codeBlocks.push(m);
    return ' ';
  });

  // 2. 提取 URL
  const urls = [];
  remainder = remainder.replace(/https?:\/\/[^\s<>"'）)，。；！？\]】}]+/g, (m) => {
    urls.push(m);
    return ' ';
  });

  // 3. 提取 {{变量}}
  const variables = [];
  remainder = remainder.replace(/\{\{[^{}]+\}\}/g, (m) => {
    variables.push(m.trim());
    return ' ';
  });

  // 4. 提取强约束否定与限定词（英文统一大写归一化）
  const constraints = [];
  for (const re of CONSTRAINT_PATTERNS) {
    const matches = remainder.match(re) || [];
    for (const m of matches) {
      constraints.push(/^[A-Za-z\s]+$/.test(m) ? m.toUpperCase().replace(/\s+/g, ' ') : m);
    }
  }

  // 5. 提取技术标识符（snake_case、camelCase、协议码、标准代号）
  const identifiers = remainder.match(IDENTIFIER_PATTERN) || [];

  // 6. 提取独立数字
  const numbers = [];
  remainder.replace(/(?<![A-Za-z_\d])\d+(?:[.,:/-]\d+)*%?(?![A-Za-z_\d])/g, (m) => {
    numbers.push(m);
    return m;
  });

  return {
    variables: unique(variables),
    numbers: unique(numbers),
    urls: unique(urls),
    codeBlocks: unique(codeBlocks),
    constraints: unique(constraints),
    identifiers: unique(identifiers),
  };
}
