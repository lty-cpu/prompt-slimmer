/**
 * 首页主交互控制器（纯浏览器本地运行，零网络外传）
 * 串联：分词统计 -> 三档预设与规则流水线 -> 信息密度诊断 -> 词级 Diff 勾选 -> 6 类质量守护(EPR) -> 多模型成本面板
 */

import { calculateAllModelCosts, formatCurrency, loadModels } from './cost.js';
import { applyDiffSelections, computeDiffHunks } from './diff.js';
import { analyzeInfoDensity } from './info-density.js';
import { runQualityGuard } from './quality-guard.js';
import { ALL_RULES, COMPRESSION_PRESETS, runOptimizationPipeline } from './rules/index.js';
import { DEFAULT_FILLERS } from './rules/filler-words.js';
import { SAMPLE_PROMPTS } from './samples.js';
import { initThemeToggle } from './theme.js';
import { countChars, countOpenAITokens } from './tokenizer.js';

const FILLERS_STORAGE_KEY = 'promptslim_custom_fillers_v1';

/** 全局应用状态（默认使用“均衡档”） */
const state = {
  models: [],
  modelsError: null,
  activePreset: 'balanced',
  enabledMap: { ...COMPRESSION_PRESETS.balanced.enabledMap },
  dedupThreshold: COMPRESSION_PRESETS.balanced.dedupThreshold,
  fewshotKeep: COMPRESSION_PRESETS.balanced.fewshotKeep,
  fillers: loadStoredFillers(),
  acceptedMap: {},
  diffPreviewOnly: false,
  currentPipeline: null,
  currentHunks: [],
  finalText: '',
  costParams: {
    expectedOutputTokens: 300,
    dailyCalls: 1000,
    cacheHitPercent: 50,
    currency: 'USD',
    usdToCnyRate: 7.2,
    sortBy: 'afterMonthlyAsc',
  },
};

function loadStoredFillers() {
  try {
    const raw = localStorage.getItem(FILLERS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_FILLERS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...DEFAULT_FILLERS];
  } catch {
    return [...DEFAULT_FILLERS];
  }
}

function saveStoredFillers(list) {
  try {
    localStorage.setItem(FILLERS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 忽略无痕/禁用存储环境
  }
}

/** 创建带类名与文本的安全 DOM 节点（严禁对用户输入使用 innerHTML） */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/** 渲染三档预设按钮激活状态与说明 */
function renderPresetBar() {
  const buttons = document.querySelectorAll('.preset-btn');
  for (const btn of buttons) {
    const key = btn.getAttribute('data-preset');
    btn.classList.toggle('is-active', key === state.activePreset);
  }
  const noteEl = document.getElementById('preset-summary-note');
  if (noteEl) {
    const preset = COMPRESSION_PRESETS[state.activePreset];
    noteEl.textContent = preset
      ? `当前档位：${preset.summary}`
      : '当前为自定义规则组合（可随时点击上方预设恢复标准档位）。';
  }
}

/** 应用指定预设档位 */
function applyPreset(presetKey) {
  const preset = COMPRESSION_PRESETS[presetKey];
  if (!preset) return;
  state.activePreset = presetKey;
  state.enabledMap = { ...preset.enabledMap };
  state.dedupThreshold = preset.dedupThreshold;
  state.fewshotKeep = preset.fewshotKeep;
  recomputeOptimization();
}

/** 渲染规则卡片与内嵌参数控件 */
function renderRulesPanel() {
  renderPresetBar();

  const latencyBadge = document.getElementById('pipeline-latency-badge');
  if (latencyBadge && state.currentPipeline) {
    latencyBadge.textContent = `本地耗时 ${state.currentPipeline.elapsedMs} ms · 零模型开销`;
  }

  const container = document.getElementById('rules-list');
  if (!container) return;
  container.replaceChildren();

  const reportsById = new Map(
    (state.currentPipeline?.ruleReports || []).map((r) => [r.id, r]),
  );

  for (const rule of ALL_RULES) {
    const report = reportsById.get(rule.id);
    const enabled = Boolean(state.enabledMap[rule.id]);

    const card = el('article', `rule-card ${enabled ? 'is-enabled' : 'is-disabled'}`);

    const header = el('div', 'rule-header');
    const toggleLabel = el('label', 'rule-toggle-label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = enabled;
    checkbox.dataset.ruleId = rule.id;
    checkbox.setAttribute('aria-label', `启用规则：${rule.name}`);
    checkbox.addEventListener('change', () => {
      state.enabledMap[rule.id] = checkbox.checked;
      state.activePreset = 'custom';
      recomputeOptimization();
    });

    const titleWrap = el('span', 'rule-title-wrap');
    titleWrap.appendChild(el('strong', 'rule-name', rule.name));
    if (rule.riskLevel === 'high') {
      titleWrap.appendChild(el('span', 'badge badge-danger', '高风险'));
    } else if (rule.riskLevel === 'medium') {
      titleWrap.appendChild(el('span', 'badge badge-warn', '结构压缩'));
    } else if (rule.id === 'cache-friendly') {
      titleWrap.appendChild(el('span', 'badge badge-info', '只检不改'));
    }
    toggleLabel.append(checkbox, titleWrap);

    let savedText = '已关闭';
    let savedClass = 'badge badge-muted';
    if (enabled) {
      if (rule.id === 'cache-friendly') {
        savedText = '仅检测提示';
        savedClass = 'badge badge-info';
      } else {
        const saved = report ? report.savedTokens : 0;
        savedText = saved > 0 ? `节省 ${saved} tokens` : '节省 0 tokens';
        savedClass = saved > 0 ? 'badge badge-success' : 'badge badge-muted';
      }
    }
    const savedBadge = el('span', savedClass, savedText);

    header.append(toggleLabel, savedBadge);
    card.appendChild(header);
    card.appendChild(el('p', 'rule-desc', rule.description));

    // 规则专属交互控件
    if (rule.id === 'dedup-sentences') {
      const ctrl = el('div', 'rule-subcontrol');
      const lbl = el('label', 'inline-label');
      lbl.htmlFor = 'dedup-threshold-slider';
      lbl.textContent = 'Jaccard 近似重复阈值：';
      const valSpan = el('strong', 'mono-val', state.dedupThreshold.toFixed(2));
      valSpan.id = 'dedup-threshold-val';

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.id = 'dedup-threshold-slider';
      slider.min = '0.50';
      slider.max = '1.00';
      slider.step = '0.02';
      slider.value = String(state.dedupThreshold);
      slider.disabled = !enabled;
      slider.addEventListener('input', () => {
        state.dedupThreshold = Number(slider.value);
        state.activePreset = 'custom';
        valSpan.textContent = state.dedupThreshold.toFixed(2);
        recomputeOptimization();
      });

      ctrl.append(lbl, slider, valSpan);
      card.appendChild(ctrl);
    }

    if (rule.id === 'filler-words') {
      const details = document.createElement('details');
      details.className = 'filler-editor';
      const summary = el(
        'summary',
        null,
        `自定义客套词表（当前 ${state.fillers.length} 条，点击增删）`,
      );
      details.appendChild(summary);

      const addRow = el('div', 'filler-add-row');
      const input = document.createElement('input');
      input.type = 'text';
      input.id = 'filler-new-input';
      input.placeholder = '输入需要过滤的中文或英文套话...';
      input.setAttribute('aria-label', '新增客套短语');

      const addBtn = el('button', 'btn btn-secondary btn-sm', '添加');
      addBtn.type = 'button';
      addBtn.addEventListener('click', () => {
        const val = input.value.trim();
        if (!val) return;
        if (!state.fillers.includes(val)) {
          state.fillers = [val, ...state.fillers];
          saveStoredFillers(state.fillers);
          input.value = '';
          recomputeOptimization();
        }
      });

      const resetBtn = el('button', 'btn btn-ghost btn-sm', '恢复默认');
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', () => {
        state.fillers = [...DEFAULT_FILLERS];
        saveStoredFillers(state.fillers);
        recomputeOptimization();
      });

      addRow.append(input, addBtn, resetBtn);
      details.appendChild(addRow);

      const chips = el('div', 'filler-chips');
      for (const phrase of state.fillers) {
        const chip = el('span', 'chip');
        chip.appendChild(el('span', null, phrase));
        const delBtn = el('button', 'chip-remove', '×');
        delBtn.type = 'button';
        delBtn.setAttribute('aria-label', `删除词条 ${phrase}`);
        delBtn.addEventListener('click', () => {
          state.fillers = state.fillers.filter((item) => item !== phrase);
          saveStoredFillers(state.fillers);
          recomputeOptimization();
        });
        chip.appendChild(delBtn);
        chips.appendChild(chip);
      }
      details.appendChild(chips);
      card.appendChild(details);
    }

    if (rule.id === 'fewshot-prune') {
      const ctrl = el('div', 'rule-subcontrol');
      const lbl = el('label', 'inline-label');
      lbl.htmlFor = 'fewshot-keep-input';
      lbl.textContent = '保留前 N 个示例：';

      const numInput = document.createElement('input');
      numInput.type = 'number';
      numInput.id = 'fewshot-keep-input';
      numInput.className = 'input-narrow';
      numInput.min = '1';
      numInput.max = '10';
      numInput.step = '1';
      numInput.value = String(state.fewshotKeep);
      numInput.disabled = !enabled;
      numInput.addEventListener('input', () => {
        state.fewshotKeep = Math.max(1, Math.min(10, Number(numInput.value) || 1));
        state.activePreset = 'custom';
        recomputeOptimization();
      });

      ctrl.append(lbl, numInput);
      card.appendChild(ctrl);
      if (enabled) {
        card.appendChild(
          el(
            'div',
            'inline-warning',
            '风险提示：删减 Few-Shot 示例可能影响模型输出格式稳定度，并导致示例中的参考数字从正文中移除。',
          ),
        );
      }
    }

    container.appendChild(card);
  }
}

/** 渲染缓存友好性检测框（只检不改，绝不编造未经校准的缓存省钱数字） */
function renderCacheDiagnostic() {
  const box = document.getElementById('cache-diagnostic-box');
  if (!box) return;
  box.replaceChildren();

  if (!state.enabledMap['cache-friendly']) {
    box.className = 'diagnostic-box is-muted';
    box.appendChild(el('strong', null, '缓存友好性检查已关闭'));
    box.appendChild(el('p', null, '开启后将检测 {{变量}} 是否出现在前部，但绝不会改写提示词。'));
    return;
  }

  const diag = state.currentPipeline?.cacheDiagnostic;
  if (!diag) {
    box.className = 'diagnostic-box is-muted';
    box.appendChild(el('p', null, '等待分析提示词结构…'));
    return;
  }

  const clsMap = {
    warn: 'diagnostic-box is-warn',
    good: 'diagnostic-box is-good',
    none: 'diagnostic-box is-neutral',
  };
  box.className = clsMap[diag.status] || 'diagnostic-box is-neutral';

  const titleText =
    diag.status === 'warn'
      ? '⚠ 缓存命中率提醒（{{变量}} 位置偏前）'
      : diag.status === 'good'
        ? '✓ 缓存前缀结构友好'
        : 'ℹ 缓存前缀检测结果';

  box.appendChild(el('strong', null, titleText));
  box.appendChild(el('p', null, diag.message));
  if (diag.suggestion) {
    box.appendChild(el('p', 'diag-suggestion', diag.suggestion));
  }
}

/** 渲染纯本地信息密度与冗余度诊断框（字符熵 + 实词密度 + 跨句重叠） */
function renderInfoDensity(text) {
  const box = document.getElementById('info-density-box');
  if (!box) return;
  box.replaceChildren();

  const stats = analyzeInfoDensity(text);
  if (stats.totalSentences === 0) {
    box.className = 'diagnostic-box is-neutral';
    box.appendChild(el('strong', null, '信息密度统计诊断（纯本地文本特征）'));
    box.appendChild(el('p', null, '输入包含完整句子的提示词后，将基于字符香农熵与实词密度标出疑似冗余句。'));
    return;
  }

  box.className = stats.flaggedSentences.length > 0 ? 'diagnostic-box is-neutral' : 'diagnostic-box is-good';
  box.appendChild(
    el(
      'strong',
      null,
      `信息密度诊断：均分 ${stats.avgDensityScore}/100（实词率 ${stats.avgContentRatio}% · 归一化熵 ${stats.avgEntropy}）`,
    ),
  );

  if (stats.flaggedSentences.length === 0) {
    box.appendChild(el('p', null, '当前优化后文本各句信息密度较高，未发现明显高虚词或高重叠冗余句。'));
    return;
  }

  box.appendChild(
    el('p', 'diag-suggestion', '以下句子（按优化后文本统计）信息密度相对偏低，可供人工审阅进一步精简：'),
  );
  const ul = el('ul', 'density-list');
  for (const item of stats.flaggedSentences) {
    const li = document.createElement('li');
    const preview =
      item.sentence.length > 56 ? `${item.sentence.slice(0, 56)}…` : item.sentence;
    li.appendChild(el('span', 'mono-val', `[${item.densityScore}分] `));
    li.appendChild(el('span', null, preview));
    if (item.reasons.length > 0) {
      li.appendChild(el('span', 'density-reason', ` — ${item.reasons.join('；')}`));
    }
    ul.appendChild(li);
  }
  box.appendChild(ul);
}

/** 根据用户对每个 diff hunk 的勾选重建最终文本，并刷新质量守护、信息密度与成本表 */
function refreshFinalOutputs() {
  const inputEl = document.getElementById('prompt-input');
  const originalText = inputEl ? inputEl.value : '';

  if (state.currentHunks.length > 0) {
    state.finalText = applyDiffSelections(state.currentHunks, state.acceptedMap);
  } else {
    state.finalText = state.currentPipeline?.optimizedText ?? originalText;
  }

  const beforeChars = countChars(originalText);
  const afterChars = countChars(state.finalText);
  const beforeTokens = countOpenAITokens(originalText);
  const afterTokens = countOpenAITokens(state.finalText);
  const savedTokens = Math.max(0, beforeTokens - afterTokens);
  const savedPct = beforeTokens > 0 ? ((savedTokens / beforeTokens) * 100).toFixed(1) : '0.0';

  const setText = (id, val) => {
    const node = document.getElementById(id);
    if (node) node.textContent = String(val);
  };

  setText('stat-before-chars', `${beforeChars} 字符`);
  setText('stat-before-tokens', `${beforeTokens} tokens`);
  setText('stat-after-chars', `${afterChars} 字符`);
  setText('stat-after-tokens', `${afterTokens} tokens`);
  setText('stat-saved-tokens', `-${savedTokens} tokens`);
  setText('stat-saved-pct', `${savedPct}%`);

  renderInfoDensity(state.finalText);
  renderDiffPanel(originalText);
  renderQualityGuard(originalText, state.finalText);
  renderCostPanel(originalText, state.finalText);
}

/** 渲染词级 Diff 对比面板（每处改动可单独勾选接受或拒绝） */
function renderDiffPanel(originalText) {
  const container = document.getElementById('diff-container');
  const metaEl = document.getElementById('diff-meta-info');
  if (!container) return;
  container.replaceChildren();

  const changeHunks = state.currentHunks.filter((h) => h.type === 'change');
  const acceptedCount = changeHunks.filter((h) => state.acceptedMap[h.id] !== false).length;

  if (metaEl) {
    metaEl.textContent =
      changeHunks.length === 0
        ? '当前无改动（优化后与原文完全一致）'
        : `共 ${changeHunks.length} 处修改，已接受 ${acceptedCount} 处`;
  }

  if (!originalText.trim()) {
    container.appendChild(
      el('p', 'empty-hint', '请在左侧粘贴提示词，或点击上方“加载示例”开始课堂演示。'),
    );
    return;
  }

  if (state.diffPreviewOnly) {
    const pre = el('pre', 'final-preview-pre', state.finalText);
    container.appendChild(pre);
    return;
  }

  const doc = el('div', 'diff-stream');
  for (const hunk of state.currentHunks) {
    if (hunk.type === 'equal') {
      doc.appendChild(el('span', 'diff-equal', hunk.text));
      continue;
    }

    const accepted = state.acceptedMap[hunk.id] !== false;
    const wrapper = el('span', `diff-hunk ${accepted ? 'is-accepted' : 'is-rejected'}`);

    const label = document.createElement('label');
    label.className = 'diff-hunk-toggle';
    label.title = accepted ? '已接受此优化（点击取消接受以保留原文）' : '已拒绝此优化（点击重新接受）';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = accepted;
    cb.setAttribute('aria-label', `接受或拒绝改动 ${hunk.id}`);
    cb.addEventListener('change', () => {
      state.acceptedMap[hunk.id] = cb.checked;
      refreshFinalOutputs();
    });
    label.appendChild(cb);
    wrapper.appendChild(label);

    if (hunk.removed) {
      const delText = hunk.removed.replace(/\n/g, '↵\n');
      wrapper.appendChild(el('del', 'diff-del', delText));
    }
    if (hunk.added) {
      const addText = hunk.added.replace(/\n/g, '↵\n');
      wrapper.appendChild(el('ins', 'diff-ins', addText));
    }

    doc.appendChild(wrapper);
  }
  container.appendChild(doc);
}

/** 渲染 6 类质量守护面板与 EPR 保留率 */
function renderQualityGuard(originalText, finalText) {
  const statusBadge = document.getElementById('quality-guard-status');
  const eprBadge = document.getElementById('quality-guard-epr');
  const listEl = document.getElementById('quality-guard-list');
  const warningsEl = document.getElementById('risk-warnings-box');
  if (!statusBadge || !listEl || !warningsEl) return;

  listEl.replaceChildren();
  warningsEl.replaceChildren();

  const report = runQualityGuard(originalText, finalText, {
    fewshotEnabled: Boolean(state.enabledMap['fewshot-prune']),
    jsonCompactEnabled: Boolean(state.enabledMap['json-compact']),
    pipelineWarnings: state.currentPipeline?.warnings || [],
  });

  if (!originalText.trim()) {
    statusBadge.className = 'badge badge-muted';
    statusBadge.textContent = '待检测';
    if (eprBadge) {
      eprBadge.className = 'badge badge-muted';
      eprBadge.textContent = 'EPR --';
    }
    listEl.appendChild(el('p', 'empty-hint', '输入提示词后自动校验 6 类关键元素与强约束词完整性。'));
    return;
  }

  statusBadge.className = report.passed ? 'badge badge-success' : 'badge badge-danger';
  statusBadge.textContent = report.passed ? '通过' : '失败';

  if (eprBadge) {
    eprBadge.className =
      report.eprPercent >= 99.9
        ? 'badge badge-success'
        : report.eprPercent >= 80
          ? 'badge badge-warn'
          : 'badge badge-danger';
    eprBadge.textContent = `实体保留率 EPR ${report.eprPercent.toFixed(1)}% (${report.totalRetained}/${report.totalBefore})`;
  }

  for (const item of report.checks) {
    const row = el('div', `guard-row ${item.passed ? 'is-pass' : 'is-fail'}`);
    const top = el('div', 'guard-row-top');
    top.appendChild(el('span', 'guard-label', item.label));
    top.appendChild(
      el(
        'span',
        item.passed ? 'badge badge-success' : 'badge badge-danger',
        item.passed
          ? `通过 (${item.beforeCount} → ${item.afterCount})`
          : `失败（缺失 ${item.missing.length} 项）`,
      ),
    );
    row.appendChild(top);

    if (!item.passed && item.missing.length > 0) {
      row.appendChild(
        el(
          'div',
          'guard-missing',
          `缺失内容：${item.missing.map((x) => x.slice(0, 48)).join(' 、 ')}`,
        ),
      );
    }
    listEl.appendChild(row);
  }

  if (report.riskWarnings.length > 0) {
    warningsEl.hidden = false;
    for (const msg of report.riskWarnings) {
      warningsEl.appendChild(el('div', 'risk-banner', `⚠ ${msg}`));
    }
  } else {
    warningsEl.hidden = true;
  }
}

/** 渲染多模型成本对照面板 */
function renderCostPanel(originalText, finalText) {
  const tbody = document.getElementById('cost-table-body');
  const noteEl = document.getElementById('cost-status-note');
  if (!tbody) return;
  tbody.replaceChildren();

  if (state.modelsError) {
    if (noteEl) noteEl.textContent = state.modelsError;
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = state.modelsError;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  if (state.models.length === 0) {
    if (noteEl) noteEl.textContent = '正在加载本地模型定价表…';
    return;
  }

  const unverifiedCount = state.models.filter((m) => !m.verified).length;
  if (noteEl) {
    noteEl.className = unverifiedCount > 0 ? 'status-note' : 'status-note is-verified';
    noteEl.textContent =
      unverifiedCount > 0
        ? `当前包含 ${unverifiedCount} 条占位示例报价（标记“⚠ 未核对”）。课程汇报或生产使用前，请对照各官方定价页核对 data/models.json 并设为 verified: true。`
        : `✓ 全部 ${state.models.length} 款模型定价已核对（可在 data/models.json 手动更新）。非 OpenAI 模型 Token 数按比例系数本地估算。`;
  }

  const rows = calculateAllModelCosts(
    state.models,
    {
      beforeText: originalText,
      afterText: finalText,
      expectedOutputTokens: state.costParams.expectedOutputTokens,
      dailyCalls: state.costParams.dailyCalls,
      cacheHitPercent: state.costParams.cacheHitPercent,
      currency: state.costParams.currency,
      usdToCnyRate: state.costParams.usdToCnyRate,
    },
    state.costParams.sortBy,
  );

  const cur = state.costParams.currency;

  for (const row of rows) {
    const { model } = row;
    const tr = document.createElement('tr');

    const tdModel = document.createElement('td');
    tdModel.className = 'col-model';
    const titleLine = el('div', 'model-title-line');
    titleLine.appendChild(el('strong', null, model.name));
    tdModel.appendChild(titleLine);

    const metaLine = el('div', 'model-meta-line');
    metaLine.appendChild(el('span', 'badge badge-muted', model.provider));
    if (!model.verified) {
      metaLine.appendChild(el('span', 'badge badge-warn', '⚠ 未核对'));
    } else {
      metaLine.appendChild(el('span', 'badge badge-success', `已核对 ${model.last_verified}`));
    }
    if (!row.supportsCache) {
      metaLine.appendChild(el('span', 'badge badge-muted', '无缓存报价'));
    }
    if (row.exceedsContext) {
      metaLine.appendChild(
        el(
          'span',
          'badge badge-danger',
          `超出上下文(${Number(model.context_window).toLocaleString()})`,
        ),
      );
    }
    if (model.source_url) {
      const link = document.createElement('a');
      link.href = model.source_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'source-link';
      link.textContent = '定价来源';
      metaLine.appendChild(link);
    }
    tdModel.appendChild(metaLine);
    tr.appendChild(tdModel);

    const tdTok = document.createElement('td');
    tdTok.appendChild(el('div', 'mono-val', `${row.beforeTokens} → ${row.afterTokens}`));
    tdTok.appendChild(
      el(
        'span',
        row.exactTokens ? 'badge badge-info' : 'badge badge-muted',
        row.encodingLabel,
      ),
    );
    tr.appendChild(tdTok);

    const tdSingle = document.createElement('td');
    tdSingle.className = 'mono-val';
    tdSingle.textContent = `${formatCurrency(row.beforeSingle, cur, 'single')} → ${formatCurrency(row.afterSingle, cur, 'single')}`;
    tr.appendChild(tdSingle);

    const tdDaily = document.createElement('td');
    tdDaily.className = 'mono-val';
    tdDaily.textContent = `${formatCurrency(row.beforeDaily, cur)} → ${formatCurrency(row.afterDaily, cur)}`;
    tr.appendChild(tdDaily);

    const tdMonthly = document.createElement('td');
    tdMonthly.className = 'mono-val';
    tdMonthly.textContent = `${formatCurrency(row.beforeMonthly, cur)} → ${formatCurrency(row.afterMonthly, cur)}`;
    tr.appendChild(tdMonthly);

    const tdSaved = document.createElement('td');
    tdSaved.className = 'mono-val';
    tdSaved.appendChild(
      el(
        'strong',
        row.savedPercent > 0 ? 'text-success' : '',
        `${formatCurrency(row.savedMonthly, cur)} (${row.savedPercent.toFixed(1)}%)`,
      ),
    );
    tr.appendChild(tdSaved);

    tbody.appendChild(tr);
  }
}

/** 当输入文本或规则参数变化时，全量重算优化管线并重置默认全部接受的新 Hunks */
function recomputeOptimization() {
  const inputEl = document.getElementById('prompt-input');
  const originalText = inputEl ? inputEl.value : '';

  const pipeline = runOptimizationPipeline(originalText, {
    enabledMap: state.enabledMap,
    dedupThreshold: state.dedupThreshold,
    fillers: state.fillers,
    fewshotKeep: state.fewshotKeep,
  });

  state.currentPipeline = pipeline;
  state.currentHunks = computeDiffHunks(originalText, pipeline.optimizedText);
  state.acceptedMap = {};
  for (const h of state.currentHunks) {
    if (h.type === 'change') {
      state.acceptedMap[h.id] = true;
    }
  }

  renderRulesPanel();
  renderCacheDiagnostic();
  refreshFinalOutputs();
}

/** 绑定全部控件事件 */
function bindEvents() {
  const inputEl = document.getElementById('prompt-input');
  if (inputEl) {
    inputEl.addEventListener('input', () => {
      recomputeOptimization();
    });
  }

  document.getElementById('preset-conservative-btn')?.addEventListener('click', () => applyPreset('conservative'));
  document.getElementById('preset-balanced-btn')?.addEventListener('click', () => applyPreset('balanced'));
  document.getElementById('preset-aggressive-btn')?.addEventListener('click', () => applyPreset('aggressive'));

  const loadSample = (key) => {
    if (!inputEl) return;
    inputEl.value = SAMPLE_PROMPTS[key] || '';
    recomputeOptimization();
  };

  document.getElementById('sample-zh-btn')?.addEventListener('click', () => loadSample('zh'));
  document.getElementById('sample-en-btn')?.addEventListener('click', () => loadSample('en'));
  document.getElementById('sample-mixed-btn')?.addEventListener('click', () => loadSample('mixed'));
  document.getElementById('clear-btn')?.addEventListener('click', () => {
    if (!inputEl) return;
    inputEl.value = '';
    recomputeOptimization();
    inputEl.focus();
  });

  document.getElementById('diff-accept-all-btn')?.addEventListener('click', () => {
    for (const h of state.currentHunks) {
      if (h.type === 'change') state.acceptedMap[h.id] = true;
    }
    refreshFinalOutputs();
  });

  document.getElementById('diff-reject-all-btn')?.addEventListener('click', () => {
    for (const h of state.currentHunks) {
      if (h.type === 'change') state.acceptedMap[h.id] = false;
    }
    refreshFinalOutputs();
  });

  const viewToggleBtn = document.getElementById('diff-view-toggle-btn');
  viewToggleBtn?.addEventListener('click', () => {
    state.diffPreviewOnly = !state.diffPreviewOnly;
    viewToggleBtn.textContent = state.diffPreviewOnly ? '切回 Diff 对比视图' : '查看纯净优化文本';
    refreshFinalOutputs();
  });

  const copyBtn = document.getElementById('copy-result-btn');
  const copyStatus = document.getElementById('copy-status');
  copyBtn?.addEventListener('click', async () => {
    if (!state.finalText) {
      if (copyStatus) copyStatus.textContent = '暂无可复制内容';
      return;
    }
    try {
      await navigator.clipboard.writeText(state.finalText);
      if (copyStatus) copyStatus.textContent = '✓ 已复制到剪贴板';
    } catch {
      const tmp = document.createElement('textarea');
      tmp.value = state.finalText;
      tmp.setAttribute('readonly', 'true');
      tmp.className = 'sr-only';
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
      if (copyStatus) copyStatus.textContent = '✓ 已复制优化文本';
    }
    setTimeout(() => {
      if (copyStatus) copyStatus.textContent = '';
    }, 2200);
  });

  const outputInput = document.getElementById('cost-output-tokens');
  outputInput?.addEventListener('input', () => {
    state.costParams.expectedOutputTokens = Math.max(0, Number(outputInput.value) || 0);
    refreshFinalOutputs();
  });

  const dailyInput = document.getElementById('cost-daily-calls');
  dailyInput?.addEventListener('input', () => {
    state.costParams.dailyCalls = Math.max(1, Number(dailyInput.value) || 1);
    refreshFinalOutputs();
  });

  const cacheSlider = document.getElementById('cost-cache-hit');
  const cacheVal = document.getElementById('cost-cache-hit-val');
  cacheSlider?.addEventListener('input', () => {
    state.costParams.cacheHitPercent = Number(cacheSlider.value) || 0;
    if (cacheVal) cacheVal.textContent = `${state.costParams.cacheHitPercent}%`;
    refreshFinalOutputs();
  });

  const currencySel = document.getElementById('cost-currency');
  const fxGroup = document.getElementById('cost-fx-group');
  currencySel?.addEventListener('change', () => {
    state.costParams.currency = currencySel.value === 'CNY' ? 'CNY' : 'USD';
    if (fxGroup) fxGroup.hidden = state.costParams.currency !== 'CNY';
    refreshFinalOutputs();
  });

  const fxInput = document.getElementById('cost-fx-rate');
  fxInput?.addEventListener('input', () => {
    state.costParams.usdToCnyRate = Math.max(0.1, Number(fxInput.value) || 7.2);
    refreshFinalOutputs();
  });

  const sortSel = document.getElementById('cost-sort-by');
  sortSel?.addEventListener('change', () => {
    state.costParams.sortBy = sortSel.value;
    refreshFinalOutputs();
  });
}

async function init() {
  initThemeToggle();
  bindEvents();

  const inputEl = document.getElementById('prompt-input');
  if (inputEl && !inputEl.value) {
    inputEl.value = SAMPLE_PROMPTS.zh;
  }

  recomputeOptimization();

  try {
    state.models = await loadModels('./data/models.json');
  } catch (err) {
    state.modelsError = `加载模型报价失败：${err.message}`;
  }
  refreshFinalOutputs();
}

init();
