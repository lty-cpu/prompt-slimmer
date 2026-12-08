/**
 * 实验结果可视化模块（/results.html）
 * 使用本地静态引用的 Chart.js 绘制：
 *   1) 压缩率 - 质量曲线
 *   2) 不同方法的成本节省柱状图
 */

import { getEffectiveTheme, initThemeToggle } from './theme.js';

const PALETTE = ['#0f766e', '#0284c7', '#d97706', '#7c3aed', '#db2777'];

const state = {
  payload: null,
  selectedTask: 'ALL',
  charts: [],
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function getThemeColors() {
  const isDark = getEffectiveTheme() === 'dark';
  return {
    text: isDark ? '#e2e8f0' : '#1e293b',
    muted: isDark ? '#94a3b8' : '#475569',
    grid: isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.1)',
  };
}

function destroyCharts() {
  for (const chart of state.charts) {
    chart.destroy();
  }
  state.charts = [];
}

/** 计算每个方法相对于同任务 Baseline 的成本节省百分比 */
function enrichRecordsWithSavings(records) {
  const baselineCostByTask = new Map();
  for (const rec of records) {
    if (rec.compression_rate === 0 || /Baseline/i.test(rec.method || '')) {
      baselineCostByTask.set(rec.task, Number(rec.cost_per_1k_usd) || 0);
    }
  }
  return records.map((rec) => {
    const base = baselineCostByTask.get(rec.task);
    const cur = Number(rec.cost_per_1k_usd) || 0;
    const savedPct =
      typeof base === 'number' && base > 0 ? Math.max(0, ((base - cur) / base) * 100) : 0;
    return { ...rec, savedPct };
  });
}

function renderCharts() {
  destroyCharts();
  const payload = state.payload;
  const ChartCtor = window.Chart;
  if (!payload || !Array.isArray(payload.records) || payload.records.length === 0 || !ChartCtor) {
    return;
  }

  const theme = getThemeColors();
  const records = enrichRecordsWithSavings(payload.records);
  const filtered =
    state.selectedTask === 'ALL'
      ? records
      : records.filter((r) => r.task === state.selectedTask);

  const tasks = Array.from(new Set(filtered.map((r) => r.task)));
  const methods = Array.from(new Set(filtered.map((r) => r.method)));

  // 图表 1：压缩率 - 质量曲线（支持 x 轴数值排序）
  const qualityCanvas = document.getElementById('quality-curve-chart');
  if (qualityCanvas) {
    const datasets = tasks.map((task, idx) => {
      const color = PALETTE[idx % PALETTE.length];
      const pts = filtered
        .filter((r) => r.task === task)
        .slice()
        .sort((a, b) => Number(a.compression_rate) - Number(b.compression_rate))
        .map((r) => ({
          x: Number(r.compression_rate),
          y: Number(r.quality_score),
          method: r.method,
          metric: r.metric_name || '质量分',
        }));

      return {
        label: task,
        data: pts,
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2.5,
        pointRadius: 5,
        pointHoverRadius: 7,
        tension: 0.2,
      };
    });

    const chart1 = new ChartCtor(qualityCanvas, {
      type: 'line',
      data: { datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: theme.text } },
          tooltip: {
            callbacks: {
              label(ctx) {
                const raw = ctx.raw;
                return `${ctx.dataset.label} · ${raw.method}：压缩率 ${raw.x}% ，${raw.metric} = ${raw.y}`;
              },
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            min: 0,
            suggestedMax: 70,
            title: { display: true, text: 'Token 压缩率 (%)', color: theme.text },
            ticks: { color: theme.muted },
            grid: { color: theme.grid },
          },
          y: {
            min: 0.5,
            max: 1.0,
            title: { display: true, text: '任务准确率 / F1 / ROUGE', color: theme.text },
            ticks: { color: theme.muted },
            grid: { color: theme.grid },
          },
        },
      },
    });
    state.charts.push(chart1);
  }

  // 图表 2：不同方法的每千条成本节省柱状图
  const costCanvas = document.getElementById('cost-savings-chart');
  if (costCanvas) {
    const datasets = tasks.map((task, idx) => {
      const color = PALETTE[idx % PALETTE.length];
      return {
        label: `${task}（每千条 USD）`,
        backgroundColor: color,
        borderRadius: 6,
        data: methods.map((method) => {
          const hit = filtered.find((r) => r.task === task && r.method === method);
          return hit ? Number(hit.cost_per_1k_usd) : 0;
        }),
      };
    });

    const chart2 = new ChartCtor(costCanvas, {
      type: 'bar',
      data: {
        labels: methods,
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: theme.text } },
          tooltip: {
            callbacks: {
              afterLabel(ctx) {
                const taskName = tasks[ctx.datasetIndex];
                const methodName = methods[ctx.dataIndex];
                const hit = filtered.find((r) => r.task === taskName && r.method === methodName);
                if (!hit || hit.savedPct <= 0) return '';
                return `相对 Baseline 节省：${hit.savedPct.toFixed(1)}%`;
              },
            },
          },
        },
        scales: {
          x: {
            ticks: { color: theme.muted },
            grid: { color: theme.grid },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: '每千条调用成本 (USD)', color: theme.text },
            ticks: { color: theme.muted },
            grid: { color: theme.grid },
          },
        },
      },
    });
    state.charts.push(chart2);
  }
}

function renderTable() {
  const tbody = document.getElementById('results-table-body');
  if (!tbody) return;
  tbody.replaceChildren();

  const payload = state.payload;
  if (!payload || !Array.isArray(payload.records)) return;

  const records = enrichRecordsWithSavings(payload.records);
  const filtered =
    state.selectedTask === 'ALL'
      ? records
      : records.filter((r) => r.task === state.selectedTask);

  for (const row of filtered) {
    const tr = document.createElement('tr');
    tr.appendChild(el('td', null, row.task));
    tr.appendChild(el('td', null, row.method));
    tr.appendChild(el('td', 'mono-val', `${Number(row.compression_rate).toFixed(1)}%`));
    tr.appendChild(
      el('td', 'mono-val', `${row.metric_name || 'Score'}: ${Number(row.quality_score).toFixed(2)}`),
    );
    tr.appendChild(el('td', 'mono-val', `$${Number(row.cost_per_1k_usd).toFixed(2)}`));
    tr.appendChild(
      el(
        'td',
        row.savedPct > 0 ? 'mono-val text-success' : 'mono-val',
        row.savedPct > 0 ? `-${row.savedPct.toFixed(1)}%` : '基准 (0%)',
      ),
    );
    tbody.appendChild(tr);
  }
}

function populateTaskFilter(records) {
  const select = document.getElementById('results-task-filter');
  if (!select) return;
  select.replaceChildren();

  const allOpt = document.createElement('option');
  allOpt.value = 'ALL';
  allOpt.textContent = '全部实验任务';
  select.appendChild(allOpt);

  const tasks = Array.from(new Set(records.map((r) => r.task).filter(Boolean)));
  for (const t of tasks) {
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = t;
    select.appendChild(opt);
  }

  select.value = state.selectedTask;
  select.addEventListener('change', () => {
    state.selectedTask = select.value;
    renderCharts();
    renderTable();
  });
}

function showEmptyState(message) {
  const emptyBox = document.getElementById('results-empty-state');
  const contentBox = document.getElementById('results-content');
  if (emptyBox) {
    emptyBox.hidden = false;
    const msgEl = document.getElementById('results-empty-msg');
    if (msgEl) msgEl.textContent = message;
  }
  if (contentBox) contentBox.hidden = true;
}

async function init() {
  initThemeToggle();

  const banner = document.getElementById('results-sample-banner');
  const emptyBox = document.getElementById('results-empty-state');
  const contentBox = document.getElementById('results-content');

  try {
    const res = await fetch('./data/results.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();

    // 兼容数组或 { records: [...] } 空数据情况
    const records = Array.isArray(payload) ? payload : payload?.records;
    if (!Array.isArray(records) || records.length === 0) {
      if (banner) banner.hidden = true;
      showEmptyState('暂无数据（data/results.json 中暂无实验记录）');
      return;
    }

    state.payload = Array.isArray(payload)
      ? { is_sample: true, records: payload }
      : payload;

    if (emptyBox) emptyBox.hidden = true;
    if (contentBox) contentBox.hidden = false;

    if (banner) {
      const isSample = state.payload.is_sample !== false;
      banner.hidden = !isSample;
      if (isSample && state.payload.note) {
        const noteEl = document.getElementById('results-sample-note');
        if (noteEl) {
          noteEl.textContent = state.payload.note.includes('示例数据')
            ? state.payload.note
            : `示例数据，非真实实验结果 — ${state.payload.note}`;
        }
      }
    }

    populateTaskFilter(records);
    renderCharts();
    renderTable();

    window.addEventListener('promptslim:themechange', () => {
      renderCharts();
    });
  } catch (err) {
    if (banner) banner.hidden = true;
    showEmptyState(`暂无数据（读取实验数据失败：${err.message}）`);
  }
}

init();
