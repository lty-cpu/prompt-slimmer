/**
 * 词级 Diff 与可交互变更块（Hunk）模块
 * 支持中文单字、英文单词、{{变量}}、URL、空白符拆分，并允许对每一处改动单独“接受/拒绝”
 */

const DIFF_TOKEN_RE =
  /(\{\{[^{}]+\}\}|https?:\/\/[^\s<>"'）)，。；！？\]】}]+|[A-Za-z0-9_]+(?:[.'/-][A-Za-z0-9_]+)*|[\u4E00-\u9FFF]|[ \t]+|\n|.)/g;

/**
 * 将文本切分为适合词级对比的最小单元数组
 * @param {string} text
 * @returns {string[]}
 */
export function tokenizeForDiff(text) {
  if (!text) return [];
  return text.match(DIFF_TOKEN_RE) || [];
}

/**
 * 在两段单元序列上运行带公共前后缀剪枝的 LCS 对比，返回原始操作序列
 * 若裁剪后长度极大（> 2200 单元），自动退化为行级 LCS 以确保界面不卡顿
 * @param {string} beforeText
 * @param {string} afterText
 * @returns {Array<{ op: 'equal'|'delete'|'insert', value: string }>}
 */
function diffUnits(beforeText, afterText) {
  if (beforeText === afterText) {
    return beforeText ? [{ op: 'equal', value: beforeText }] : [];
  }

  let a = tokenizeForDiff(beforeText);
  let b = tokenizeForDiff(afterText);

  let prefixLen = 0;
  while (prefixLen < a.length && prefixLen < b.length && a[prefixLen] === b[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < a.length - prefixLen &&
    suffixLen < b.length - prefixLen &&
    a[a.length - 1 - suffixLen] === b[b.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const aMid = a.slice(prefixLen, a.length - suffixLen);
  const bMid = b.slice(prefixLen, b.length - suffixLen);

  // 规模保护：超大文本退化为按行切分，避免 O(N*M) 内存溢出
  if (aMid.length * bMid.length > 4_000_000) {
    a = beforeText.split(/(\n)/);
    b = afterText.split(/(\n)/);
    return computeLcsOps(a, b);
  }

  const ops = [];
  if (prefixLen > 0) {
    ops.push({ op: 'equal', value: a.slice(0, prefixLen).join('') });
  }
  ops.push(...computeLcsOps(aMid, bMid));
  if (suffixLen > 0) {
    ops.push({ op: 'equal', value: a.slice(a.length - suffixLen).join('') });
  }
  return ops;
}

/**
 * 标准动态规划计算最小编辑脚本（合并连续同类操作）
 * @param {string[]} a
 * @param {string[]} b
 */
function computeLcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ op: 'insert', value: b.join('') }];
  if (m === 0) return [{ op: 'delete', value: a.join('') }];

  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i * width + j] = dp[(i + 1) * width + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * width + j];
        const right = dp[i * width + (j + 1)];
        dp[i * width + j] = down >= right ? down : right;
      }
    }
  }

  const rawOps = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rawOps.push({ op: 'equal', value: a[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      rawOps.push({ op: 'delete', value: a[i] });
      i += 1;
    } else {
      rawOps.push({ op: 'insert', value: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    rawOps.push({ op: 'delete', value: a[i] });
    i += 1;
  }
  while (j < m) {
    rawOps.push({ op: 'insert', value: b[j] });
    j += 1;
  }

  // 合并相邻同类操作，减小后续节点数
  const merged = [];
  for (const item of rawOps) {
    const prev = merged[merged.length - 1];
    if (prev && prev.op === item.op) {
      prev.value += item.value;
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

/**
 * 将连续的 delete / insert 归并成可单独接受/拒绝的变更块（Hunk）
 * @param {string} beforeText
 * @param {string} afterText
 * @returns {Array<{ id: string, type: 'equal'|'change', text?: string, removed?: string, added?: string }>}
 */
export function computeDiffHunks(beforeText, afterText) {
  const ops = diffUnits(beforeText || '', afterText || '');
  const hunks = [];
  let changeCounter = 0;
  let pendingDelete = '';
  let pendingInsert = '';

  const flushChange = () => {
    if (pendingDelete || pendingInsert) {
      changeCounter += 1;
      hunks.push({
        id: `hunk-${changeCounter}`,
        type: 'change',
        removed: pendingDelete,
        added: pendingInsert,
      });
      pendingDelete = '';
      pendingInsert = '';
    }
  };

  for (const op of ops) {
    if (op.op === 'equal') {
      flushChange();
      if (op.value) {
        hunks.push({
          id: `eq-${hunks.length + 1}`,
          type: 'equal',
          text: op.value,
        });
      }
    } else if (op.op === 'delete') {
      pendingDelete += op.value;
    } else if (op.op === 'insert') {
      pendingInsert += op.value;
    }
  }
  flushChange();

  return hunks;
}

/**
 * 根据每个变更块的“接受/拒绝”选择重建最终提示词
 * - accepted === true：采用优化后内容（hunk.added）
 * - accepted === false：回退为原始片段（hunk.removed）
 * @param {Array<{ id: string, type: 'equal'|'change', text?: string, removed?: string, added?: string }>} hunks
 * @param {Record<string, boolean>} acceptedMap
 * @returns {string}
 */
export function applyDiffSelections(hunks, acceptedMap = {}) {
  if (!Array.isArray(hunks) || hunks.length === 0) return '';
  return hunks
    .map((hunk) => {
      if (hunk.type === 'equal') return hunk.text || '';
      const accepted = acceptedMap[hunk.id] !== false;
      return accepted ? hunk.added || '' : hunk.removed || '';
    })
    .join('');
}
