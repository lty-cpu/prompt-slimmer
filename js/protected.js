/**
 * 保护区扫描、占位替换与关键实体提取模块
 * 保护区包括：代码块（围栏与行内）、URL、{{变量}}、引号内文字、独立数字
 * 使用 Unicode 私有区哨兵字符 \uE000P<id>\uE001 进行临时屏蔽，保证正文改写不会破坏受保护内容
 */

const SENTINEL_START = '\uE000P';
const SENTINEL_END = '\uE001';
const SENTINEL_REGEX = /\uE000P(\d+)\uE001/g;

// 按优先级从高到低匹配，防止内部子串被拆散（例如代码块里的 URL 或引号里的数字）
const PROTECTED_PATTERN = new RegExp(
  [
    '```[\\s\\S]*?```', // 1. Markdown 围栏代码块
    '`[^`\\r\\n]+`', // 2. 行内代码
    'https?:\\/\\/[^\\s<>"\'）)，。；！？\\]】}]+', // 3. HTTP/HTTPS URL
    '\\{\\{[^{}]+\\}\\}', // 4. 双花括号模板变量
    '"[^"\\r\\n]+"', // 5. 英文双引号内容
    '“[^”\\r\\n]+”', // 6. 中文双引号内容
    '「[^」\\r\\n]+」', // 7. 中文直角引号内容
    '(?<![A-Za-z_\\d])\\d+(?:[.,:/-]\\d+)*%?(?![A-Za-z_\\d])', // 8. 独立数字/小数/百分比/版本或日期数字
  ].join('|'),
  'g',
);

/**
 * 将文本中的所有保护区替换为哨兵占位符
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
 * 从原始文本（未经哨兵替换）提取四类需质量守护校验的关键实体，返回去重后的有序列表
 * 注：抽取顺序依次剥离 代码块 -> URL -> {{变量}} -> 独立数字，避免网址端口号等被重复计为数字
 * @param {string} text
 * @returns {{ variables: string[], numbers: string[], urls: string[], codeBlocks: string[] }}
 */
export function extractProtectedEntities(text) {
  if (!text) {
    return { variables: [], numbers: [], urls: [], codeBlocks: [] };
  }

  const unique = (arr) => Array.from(new Set(arr));

  // 1. 提取围栏代码块与行内代码，并从副本中移除，避免代码内数字被单独误判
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

  // 3. 提取 {{变量}} 占位符
  const variables = [];
  remainder = remainder.replace(/\{\{[^{}]+\}\}/g, (m) => {
    variables.push(m.trim());
    return ' ';
  });

  // 4. 提取独立数字（含小数、百分比、带连字符或斜杠的数值表达）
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
  };
}
