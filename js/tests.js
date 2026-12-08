/**
 * 浏览器端零依赖单元测试套件（/tests.html）
 * 覆盖：保护区隔离、空白与标点、客套词移除、重复与近似重复句合并、Few-Shot、缓存检测、Diff 重建、质量守护与成本计算
 */

import { calculateModelCost } from './cost.js';
import { applyDiffSelections, computeDiffHunks } from './diff.js';
import { analyzeInfoDensity } from './info-density.js';
import { extractProtectedEntities } from './protected.js';
import { runQualityGuard } from './quality-guard.js';
import { cacheFriendlyRule } from './rules/cache-friendly.js';
import { dedupSentencesRule } from './rules/dedup-sentences.js';
import { fewshotPruneRule } from './rules/fewshot-prune.js';
import { fillerWordsRule } from './rules/filler-words.js';
import { ALL_RULES, COMPRESSION_PRESETS, runOptimizationPipeline } from './rules/index.js';
import { jsonCompactRule } from './rules/json-compact.js';
import { phraseCompressRule } from './rules/phrase-compress.js';
import { whitespacePunctuationRule } from './rules/whitespace-punctuation.js';
import { initThemeToggle } from './theme.js';
import { countOpenAITokens, estimateTokensForProvider } from './tokenizer.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败');
}

function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(`${msg || '值不相等'}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}

const TEST_CASES = [
  {
    name: '1. 保护区：代码块内多余空格与标点不得被空白规则改动',
    fn() {
      const code = '```python\nx   =   "谢谢，   100!!!"\n```';
      const input = `请执行以下代码！！！\n\n\n${code}`;
      const out = whitespacePunctuationRule.apply(input).text;
      assert(out.includes(code), '围栏代码块内部被修改');
      assert(out.startsWith('请执行以下代码！'), '正文中重复标点未被合并');
    },
  },
  {
    name: '2. 保护区：引号内客套语与 URL / {{变量}} / 数字不得被删除',
    fn() {
      const input =
        '你好，请将原文中 "非常感谢您的帮助" 原样保留，参考 https://a.com/doc?x=1&y=2 与 {{user_name}}，限 500 字。';
      const out = fillerWordsRule.apply(input).text;
      assert(out.includes('"非常感谢您的帮助"'), '引号内文字被客套规则误删');
      assert(out.includes('https://a.com/doc?x=1&y=2'), 'URL 被破坏');
      assert(out.includes('{{user_name}}'), '模板变量被破坏');
      assert(out.includes('500'), '数字被破坏');
      assert(!out.startsWith('你好，'), '句首客套语未移除');
    },
  },
  {
    name: '3. 保护区：行内代码中的重复感叹号保留原样',
    fn() {
      const input = '使用 `alert("OK!!!")`，然后完成输出！！！';
      const out = whitespacePunctuationRule.apply(input).text;
      assert(out.includes('`alert("OK!!!")`'), '行内代码被误改');
      assert(out.endsWith('输出！'), '正文重复标点未合并');
    },
  },
  {
    name: '4. 重复句合并：完全重复句子应被移除',
    fn() {
      const input = '所有结论必须附上来源编号。\n所有结论必须附上来源编号。\n禁止编造数据。';
      const res = dedupSentencesRule.apply(input, { dedupThreshold: 0.78 });
      const count = res.text.split('所有结论必须附上来源编号').length - 1;
      assertEqual(count, 1, '完全重复句应只保留 1 次');
      assert(res.changes.length === 1, '应记录 1 条去重变更');
    },
  },
  {
    name: '5. 近似重复句合并：高 Jaccard 相似度应合并，提高阈值可拒绝合并',
    fn() {
      const input =
        '所有字段必须标注数据类型，且总字数严格控制在 300 字以内。\n所有字段都必须标注数据类型，总字数严格控制在 300 字以内。';
      const merged = dedupSentencesRule.apply(input, { dedupThreshold: 0.72 });
      assertEqual(merged.changes.length, 1, '阈值 0.72 下应合并近似句');

      const strict = dedupSentencesRule.apply(input, { dedupThreshold: 0.95 });
      assertEqual(strict.changes.length, 0, '阈值 0.95 下不应合并非完全相同句');
    },
  },
  {
    name: '6. 重复句安全门控：近似句若包含不同数字，绝对禁止误删',
    fn() {
      const input = '第一阶段限制字数在 200 字以内。\n第二阶段限制字数在 500 字以内。';
      const res = dedupSentencesRule.apply(input, { dedupThreshold: 0.55 });
      assert(res.text.includes('200') && res.text.includes('500'), '含不同数字的句子被错误合并');
      assertEqual(res.changes.length, 0, '不同受保护数值时不应触发删除');
    },
  },
  {
    name: '7. 客套词自定义词表：支持新增用户自定义短语',
    fn() {
      const input = '请务必尊享VIP服务：输出三点总结。';
      const res = fillerWordsRule.apply(input, { fillers: ['请务必尊享VIP服务'] });
      assert(!res.text.includes('VIP服务'), '自定义客套短语未能清除');
      assert(res.text.includes('输出三点总结。'), '核心指令丢失');
    },
  },
  {
    name: '8. Few-Shot 精简：默认关闭，开启后保留前 N 个且不误删后续段落',
    fn() {
      assertEqual(fewshotPruneRule.defaultEnabled, false, 'Few-Shot 规则应默认关闭');
      const input =
        '示例 1：\n输入 A -> 输出 B\n\n示例 2：\n输入 C -> 输出 D\n\n示例 3：\n输入 E -> 输出 F\n\n输出格式：仅输出 JSON。';
      const out = fewshotPruneRule.apply(input, { fewshotKeep: 1 });
      assert(out.text.includes('示例 1'), '前 1 个示例应保留');
      assert(!out.text.includes('示例 2') && !out.text.includes('示例 3'), '多余示例应移除');
      assert(out.text.includes('输出格式：仅输出 JSON。'), '示例之后的独立段落不应被误删');
      assert(Boolean(out.warning), '删除示例时应产生高风险警告');

      const enInput =
        'Example 1:\nInput: A\nOutput: B\n\nExample 2:\nInput: C\nOutput: D\n\nOutput Format: JSON only.';
      const enOut = fewshotPruneRule.apply(enInput, { fewshotKeep: 1 });
      assert(enOut.text.includes('Input: A') && !enOut.text.includes('Input: C'), '英文示例体应整块删除');
      assert(enOut.text.includes('Output Format: JSON only.'), 'Output Format 后续段落应保留');
    },
  },
  {
    name: '9. 缓存友好性检查：只提示不改写（前部 {{变量}} 触发 warn，尾部触发 good）',
    fn() {
      const frontPrompt = `分析 {{doc}} 并生成报告。${'这是固定的长篇输出格式与严格业务约束规则描述。'.repeat(4)}`;
      const frontRes = cacheFriendlyRule.apply(frontPrompt);
      assertEqual(frontRes.text, frontPrompt, '缓存规则不得修改文本');
      assertEqual(frontRes.diagnostics.status, 'warn', '前部变量应给出缓存优化建议');

      const backPrompt = `${'这是固定的长篇输出格式与严格业务约束规则描述。'.repeat(4)}\n待分析内容：{{doc}}`;
      const backRes = cacheFriendlyRule.apply(backPrompt);
      assertEqual(backRes.diagnostics.status, 'good', '尾部变量应判定为前缀结构良好');
    },
  },
  {
    name: '10. 质量守护：全部保留时通过；人工删去数字或变量时准确报告失败',
    fn() {
      const orig = '分析 {{topic}}，限 100 字，参考 https://example.com 与 `v1`。';
      const good = runQualityGuard(orig, '分析 {{topic}}，限 100 字，参考 https://example.com 与 `v1`。');
      assertEqual(good.passed, true, '完整保留全部受保护实体时应通过');

      const badVar = runQualityGuard(orig, '限 100 字，参考 https://example.com 与 `v1`。');
      assertEqual(badVar.passed, false, '丢失 {{topic}} 时应失败');
      const varCheck = badVar.checks.find((c) => c.key === 'variables');
      assert(varCheck.missing.includes('{{topic}}'), '缺失项应列出 {{topic}}');

      const badNum = runQualityGuard(orig, '分析 {{topic}}，参考 https://example.com 与 `v1`。');
      assertEqual(badNum.passed, false, '丢失数字 100 时应失败');
    },
  },
  {
    name: '11. 实体提取一致性：URL 内端口号不应重复误判为正文数字',
    fn() {
      const entities = extractProtectedEntities('访问 https://localhost:8080/v2 并返回 200。');
      assertEqual(entities.urls.length, 1, '应提取 1 个 URL');
      assert(entities.numbers.includes('200'), '应提取独立数字 200');
      assert(!entities.numbers.includes('8080'), 'URL 内端口号 8080 不应作为独立数字');
    },
  },
  {
    name: '12. 词级 Diff 与单项拒绝重建：全部拒绝必须精确还原原文',
    fn() {
      const before = '你好，请输出摘要！！！请输出摘要！！！';
      const after = '请输出摘要！';
      const hunks = computeDiffHunks(before, after);
      const rejectAllMap = {};
      for (const h of hunks) {
        if (h.type === 'change') rejectAllMap[h.id] = false;
      }
      assertEqual(applyDiffSelections(hunks, rejectAllMap), before, '全部拒绝应精确还原原始文本');
    },
  },
  {
    name: '13. 规则管线统一接口：全规则（7 条）导出结构完整且能按顺序计算节省 token',
    fn() {
      assert(ALL_RULES.length === 7, '应包含 7 条标准规则');
      for (const rule of ALL_RULES) {
        assert(typeof rule.id === 'string' && typeof rule.apply === 'function', `规则 ${rule.id} 接口不完整`);
      }
      const res = runOptimizationPipeline('非常感谢！！！   请保留 {{x}} 。\n\n\n请保留 {{x}} 。');
      assert(res.optimizedText.includes('{{x}}'), '管线运行后变量丢失');
      assert(res.ruleReports.length === 7, '管线报告条数不匹配');
      assert(typeof res.elapsedMs === 'number', '应记录本地压缩耗时');
    },
  },
  {
    name: '14. 本地分词与多厂商估算标注',
    fn() {
      const n = countOpenAITokens('你好 PromptSlim');
      assert(n > 0, 'gpt-tokenizer o200k_base 返回 token 应大于 0');
      const openai = estimateTokensForProvider('Hello world', 'OpenAI');
      const claude = estimateTokensForProvider('Hello world', 'Anthropic');
      assertEqual(openai.exact, true, 'OpenAI 应为精确分词');
      assertEqual(claude.exact, false, 'Anthropic 应标注为估算');
      assert(claude.encodingLabel.includes('估算'), '非 OpenAI 标注必须含“估算”字样');
    },
  },
  {
    name: '15. 成本测算：支持 cached_input_price_per_1m 为 null 及 USD/CNY 切换',
    fn() {
      const noCacheModel = {
        id: 'm1',
        provider: 'Qwen',
        name: 'NoCache',
        input_price_per_1m: 2,
        cached_input_price_per_1m: null,
        output_price_per_1m: 6,
        context_window: 128000,
      };
      const usdRow = calculateModelCost(noCacheModel, {
        beforeText: '你好'.repeat(100),
        afterText: '你好'.repeat(50),
        expectedOutputTokens: 100,
        dailyCalls: 500,
        cacheHitPercent: 80,
        currency: 'USD',
        usdToCnyRate: 7.2,
      });
      const cnyRow = calculateModelCost(noCacheModel, {
        beforeText: '你好'.repeat(100),
        afterText: '你好'.repeat(50),
        expectedOutputTokens: 100,
        dailyCalls: 500,
        cacheHitPercent: 80,
        currency: 'CNY',
        usdToCnyRate: 7.2,
      });
      assertEqual(usdRow.supportsCache, false, 'null 缓存价应识别为不支持缓存折扣');
      assert(usdRow.savedMonthly > 0, '压缩后月成本应下降');
      assert(Math.abs(cnyRow.afterMonthly - usdRow.afterMonthly * 7.2) < 1e-6, 'CNY 应严格按汇率换算');
    },
  },
  {
    name: '16. 句式精简替换：压缩啰嗦中英文短语且绝不改动引号内原话',
    fn() {
      const input =
        '请按照以下标准进行评测，不要输出任何额外的解释说明文字；in order to test "due to the fact that" keep it.';
      const out = phraseCompressRule.apply(input).text;
      assert(out.includes('按以下标准'), '中文啰嗦短语应被替换');
      assert(out.includes('不要输出额外解释'), '应保留否定约束“不要”');
      assert(out.includes('to test "due to the fact that"'), '英文短语替换同时应保护引号内原句');
    },
  },
  {
    name: '17. 紧凑 JSON 格式化：仅压缩语法合法块，非法 JSON 原样跳过',
    fn() {
      const validBlock = '```json\n{\n  "a": 1,\n  "b": "ok"\n}\n```';
      const invalidBlock = '```json\n{\n  "x": {{var}}\n}\n```';
      const out = jsonCompactRule.apply(`${validBlock}\n\n${invalidBlock}`).text;
      assert(out.includes('{"a":1,"b":"ok"}'), '合法 JSON 应被压缩为单行');
      assert(out.includes(invalidBlock), '含模板变量的非标准 JSON 必须原样保留');
    },
  },
  {
    name: '18. 质量守护 JSON 语义等价：合法 JSON 压缩后仍通过校验，篡改字段则失败',
    fn() {
      const orig = '```json\n{\n  "timeout_ms": 500\n}\n```';
      const compact = '```json\n{"timeout_ms":500}\n```';
      const tampered = '```json\n{"timeout_ms":999}\n```';
      assertEqual(runQualityGuard(orig, compact).passed, true, '语义等价 JSON 压缩应通过');
      assertEqual(runQualityGuard(orig, tampered).passed, false, 'JSON 数值被篡改应失败');
    },
  },
  {
    name: '19. 质量守护 6 类扩展：强约束否定词与技术标识符缺失可被精确检出',
    fn() {
      const orig = '必须禁止 SQL 注入，调用 sanitizeInput 处理 user_id，MUST NOT 跳过。';
      const lostNeg = '调用 sanitizeInput 处理 user_id，SQL 检查。';
      const report = runQualityGuard(orig, lostNeg);
      assertEqual(report.passed, false, '丢失强约束词应判定失败');
      assert(report.eprPercent < 100, 'EPR 保留率应低于 100%');
      const cCheck = report.checks.find((c) => c.key === 'constraints');
      assert(cCheck.missing.includes('禁止') && cCheck.missing.includes('MUST NOT'), '应列出丢失的强约束词');
    },
  },
  {
    name: '20. 信息密度诊断：识别高虚词低密度句子并输出 0~100 均分',
    fn() {
      const text =
        '非常感谢您的耐心帮助，麻烦您帮我一下可以吗，非常感谢您。\n必须严格限制接口延迟不超过 500 ms 并输出 JSON_STRICT_V2。';
      const stats = analyzeInfoDensity(text);
      assertEqual(stats.totalSentences, 2, '应识别 2 个句子');
      assert(stats.avgDensityScore > 0 && stats.avgDensityScore <= 100, '均分应在 0~100');
      assert(stats.flaggedSentences.length >= 1, '应标出低信息密度客套句');
      assert(stats.flaggedSentences[0].sentence.includes('非常感谢'), '最冗余句应排在首位');
    },
  },
  {
    name: '21. 三档压缩预设：压缩率单调递增且保守/均衡档保持 100% EPR',
    fn() {
      const prompt =
        '你好，非常感谢！请按照以下标准进行评估，不要输出任何额外的解释说明文字。\n- 必须保留 500 ms 指标。\n- 必须保留 500 ms 指标。\n\n```json\n{\n  "k": 1\n}\n```\n\n示例 1：\n输入 A\n输出 1\n\n示例 2：\n输入 B\n输出 2';
      const runPreset = (key) => {
        const p = COMPRESSION_PRESETS[key];
        const out = runOptimizationPipeline(prompt, {
          enabledMap: p.enabledMap,
          dedupThreshold: p.dedupThreshold,
          fewshotKeep: p.fewshotKeep,
        });
        return {
          tokens: countOpenAITokens(out.optimizedText),
          guard: runQualityGuard(prompt, out.optimizedText),
        };
      };
      const c = runPreset('conservative');
      const b = runPreset('balanced');
      const a = runPreset('aggressive');
      assert(c.tokens >= b.tokens && b.tokens >= a.tokens, '三档压缩后 Token 应呈非增趋势');
      assertEqual(c.guard.eprPercent, 100, '保守档应保持 100% EPR');
      assertEqual(b.guard.eprPercent, 100, '均衡档应保持 100% EPR');
    },
  },
];

export function runAllTests() {
  const results = [];
  for (const tc of TEST_CASES) {
    const start = performance.now();
    try {
      tc.fn();
      results.push({
        name: tc.name,
        passed: true,
        durationMs: Number((performance.now() - start).toFixed(2)),
        error: null,
      });
    } catch (err) {
      results.push({
        name: tc.name,
        passed: false,
        durationMs: Number((performance.now() - start).toFixed(2)),
        error: err?.message || String(err),
      });
    }
  }
  return results;
}

function renderResults() {
  const output = document.getElementById('tests-output');
  const badge = document.getElementById('tests-summary-badge');
  if (!output || !badge) return;

  const results = runAllTests();
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;

  badge.className = failedCount === 0 ? 'badge badge-success' : 'badge badge-danger';
  badge.textContent =
    failedCount === 0
      ? `全部通过 (${passedCount}/${results.length})`
      : `失败 ${failedCount} 项 (${passedCount}/${results.length})`;

  output.replaceChildren();
  for (const r of results) {
    const row = document.createElement('div');
    row.className = `test-row ${r.passed ? 'is-pass' : 'is-fail'}`;

    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = r.name;
    left.appendChild(title);
    if (r.error) {
      const errP = document.createElement('div');
      errP.className = 'guard-missing';
      errP.textContent = r.error;
      left.appendChild(errP);
    }

    const right = document.createElement('span');
    right.className = r.passed ? 'badge badge-success' : 'badge badge-danger';
    right.textContent = r.passed ? `PASS (${r.durationMs} ms)` : 'FAIL';

    row.append(left, right);
    output.appendChild(row);
  }
}

initThemeToggle();
renderResults();
document.getElementById('rerun-tests-btn')?.addEventListener('click', renderResults);
