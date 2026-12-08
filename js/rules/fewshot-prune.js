/**
 * 规则 4：精简 Few-Shot 示例（默认关闭，高风险提示）
 * 识别“示例 1 / Example 1 / 案例一 / Shot 2”等区块，仅保留前 N 个示例
 */

const EXAMPLE_HEADING_RE =
  /^(?:#{1,6}\s*|[-*+]\s+|\*\*)?(?:示例|例子|案例|范例|Example|Shot|Case)\s*(?:\d+|[一二三四五六七八九十]+)\b/i;

const SECTION_BREAK_RE =
  /^(?:#{1,6}\s+(?!.*?(?:示例|例子|案例|范例|Example|Shot|Case)\s*(?:\d+|[一二三四五六七八九十]+))|---+$|(?:输出格式|输出要求|约束条件|任务要求|规则说明|待处理内容|待分析内容|正式输入|任务描述|注意事项|Output\s+Format|Constraints|Requirements|Rules|Task\s+Description|Final\s+Input)\s*[:：])/i;

export const fewshotPruneRule = {
  id: 'fewshot-prune',
  name: '精简 Few-Shot 示例（谨慎开启）',
  description: '识别“示例 / Example”编号区块并仅保留前 N 个。注意：删减示例可能改变输出格式对齐并移除其中示例数字！',
  defaultEnabled: false,
  riskLevel: 'high',

  /**
   * @param {string} text
   * @param {{ fewshotKeep?: number }} [ctx]
   */
  apply(text, ctx = {}) {
    if (!text) return { text: '', changes: [], warning: null };

    const keepCount = Math.max(1, Math.min(10, Number(ctx.fewshotKeep ?? 1)));
    const lines = text.replace(/\r\n?/g, '\n').split('\n');

    // 先标出围栏代码块范围，避免把代码块内部的 Example 字样误认为示例标题
    let inFence = false;
    const lineInFence = lines.map((line) => {
      const trimmed = line.trim();
      const wasInFence = inFence;
      if (trimmed.startsWith('```')) {
        inFence = !inFence;
        return true;
      }
      return wasInFence;
    });

    // 定位所有 Few-Shot 区块起止行号
    /** @type {Array<{ start: number, end: number, heading: string }>} */
    const blocks = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lineInFence[i]) continue;
      if (!EXAMPLE_HEADING_RE.test(lines[i].trim())) continue;

      let end = i;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (!lineInFence[j]) {
          const t = lines[j].trim();
          if (EXAMPLE_HEADING_RE.test(t) || SECTION_BREAK_RE.test(t)) {
            break;
          }
        }
        end = j;
      }
      // 回退区块尾部的空行，保持后续正文分段清晰
      while (end > i && !lines[end].trim()) {
        end -= 1;
      }
      blocks.push({ start: i, end, heading: lines[i].trim() });
      i = end;
    }

    if (blocks.length <= keepCount) {
      return {
        text,
        changes: [],
        totalExamples: blocks.length,
        keptExamples: blocks.length,
        warning: null,
      };
    }

    const removedBlocks = blocks.slice(keepCount);
    const removeLineFlags = new Array(lines.length).fill(false);
    const changes = [];

    for (const blk of removedBlocks) {
      for (let k = blk.start; k <= blk.end; k += 1) {
        removeLineFlags[k] = true;
      }
      changes.push({
        ruleId: 'fewshot-prune',
        description: `删除多余示例区块（${blk.heading.slice(0, 30)}）`,
        before: lines.slice(blk.start, blk.end + 1).join('\n'),
        after: '',
      });
    }

    const remainingLines = lines.filter((_, idx) => !removeLineFlags[idx]);
    const cleaned = remainingLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

    return {
      text: cleaned,
      changes,
      totalExamples: blocks.length,
      keptExamples: keepCount,
      warning: `已裁剪 ${removedBlocks.length} 个 Few-Shot 示例（共 ${blocks.length} 个，保留前 ${keepCount} 个）。模型 Few-Shot 对齐表现可能受影响，请结合右侧质量守护提示复核。`,
    };
  },
};
