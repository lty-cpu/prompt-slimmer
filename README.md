# 提示词瘦身（PromptSlim）

《文本分析与大模型》课程演示项目：纯静态、纯浏览器本地运行的提示词冗余分析、词级 Diff 编辑、保护区质量守护与多模型 API 成本对比工具。

- **技术栈**：纯原生 `HTML5 + CSS3 + ES Modules`，零前端框架、零构建步骤（No Build Step）。
- **离线依赖**：`vendor/gpt-tokenizer-o200k.esm.js`（4.1.2）与 `vendor/chart.umd.min.js`（4.6.3）均已下载至本地 `/vendor`。
- **隐私承诺**：用户输入的提示词全程在浏览器内存与 `localStorage` 中本地运算，并通过 `_headers` 中的严格 CSP（`default-src 'self'; connect-src 'self'`）阻止任何外部服务器请求。

---

## 目录结构

```text
D:\prompt-slimmer
├── _headers                  # Cloudflare Pages 安全头（CSP）与静态资源缓存策略
├── robots.txt                # 搜索引擎抓取规则
├── sitemap.xml               # 站点地图
├── README.md                 # 本说明文档
├── index.html                # 首页（提示词优化器）
├── results.html              # 实验结果可视化页（Chart.js）
├── about.html                # 方法论、隐私声明与课程信息页
├── tests.html                # 浏览器端零依赖单元测试页（21 项用例）
├── docs/
│   └── RESEARCH_LOG.md       # 文献调研、设计决策权衡、迭代记录与 PPT 提纲
├── eval/
│   ├── README.md             # 课程定量评测操作手册
│   ├── run-eval.mjs          # 零依赖 Node 评测脚本（--mode=dry / --mode=live）
│   └── datasets/
│       └── benchmark.json    # 三任务可扩展评测集（信息抽取 / 代码分类 / 约束摘要）
├── assets/
│   ├── favicon.svg           # 站点图标
│   └── og-card.svg           # Open Graph 分享卡片
├── css/
│   └── style.css             # 自适应浅色/深色主题与响应式布局
├── data/
│   ├── models.json           # 6 个占位模型价格表（待核对并替换为真实价格）
│   └── results.json          # 示例实验结果数据（待替换为真实课程评测数据）
├── vendor/
│   ├── gpt-tokenizer-o200k.esm.js
│   ├── chart.umd.min.js
│   └── LICENSES.txt
└── js/
    ├── about.js              # 关于页入口（主题同步）
    ├── cost.js               # 多模型单次/日/月成本测算与 USD/CNY 换算
    ├── diff.js               # 词级 LCS Diff 与可交互 Hunk 勾选重建
    ├── extensions.js         # 预留扩展接口（BYOK 改写 / 日志聚类，暂未实现）
    ├── protected.js          # 保护区哨兵替换与关键实体提取
    ├── quality-guard.js      # 优化前后 {{变量}}/数字/URL/代码块完整性检查
    ├── results.js            # 实验图表渲染与空数据/示例数据横幅控制
    ├── samples.js            # 中/英/中英混合三段演示示例提示词
    ├── tests.js              # 浏览器单元测试套件（15 项用例）
    ├── theme.js              # 自动/浅色/深色主题切换
    ├── tokenizer.js          # OpenAI 精确分词与跨厂商比例估算
    ├── ui.js                 # 首页交互控制器
    └── rules/
        ├── index.js                  # 规则流水线编排与逐条节省统计
        ├── whitespace-punctuation.js # 规则 1：空白与重复标点清理
        ├── filler-words.js           # 规则 2：中英文客套话清理（词表可编辑）
        ├── dedup-sentences.js        # 规则 3：重复与近似重复句合并（2-gram Jaccard）
        ├── fewshot-prune.js          # 规则 4：Few-Shot 示例精简（默认关闭，高风险提示）
        └── cache-friendly.js         # 规则 5：缓存前缀友好性检查（只检不改）
```

---

## 本地预览方法

> **注意**：本项目使用了原生 ES Modules（`<script type="module">`）和同源 `fetch('./data/models.json')`，请通过本地 HTTP 服务器启动，**不要**直接双击 `.html` 使用 `file://` 协议打开（否则会被浏览器的同源策略拦截）。

### 方式一：使用 Python（推荐，系统一般已预装）

```bash
cd D:\prompt-slimmer
python -m http.server 8080
```

然后在浏览器访问：

- 优化器首页：<http://127.0.0.1:8080/>
- 实验结果页：<http://127.0.0.1:8080/results.html>
- 方法与说明：<http://127.0.0.1:8080/about.html>
- 浏览器自测：<http://127.0.0.1:8080/tests.html>

### 方式二：使用 VS Code Live Server 或 Node

在项目根目录运行 `npx --yes serve . -l 8080`，随后访问 <http://127.0.0.1:8080/>。

---

## Cloudflare Pages 部署步骤

本项目无需构建命令，目录内容即为最终发布产物。

### 方法 A：直接上传文件夹（最简单，适合快速交作业/演示）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，进入 **Workers & Pages** → **Create** → **Pages** → **Upload assets**（直接上传）。
2. 输入项目名称（例如 `prompt-slimmer`）。
3. 将整个 `D:\prompt-slimmer` 文件夹拖拽上传（确保根目录直接包含 `index.html` 与 `_headers`）。
4. 点击 **Deploy site**，等待数秒即可获得 `https://<project>.pages.dev` 访问地址，同时 `_headers` 中的 CSP 与缓存策略会自动生效。

### 方法 B：连接 Git 仓库自动部署

1. 将本目录推送至 GitHub / GitLab 仓库。
2. 在 Cloudflare Pages 中选择 **Connect to Git**，选择对应仓库：
   - **Production branch**：`main`
   - **Build command（构建命令）**：留空（或直接跳过不填）
   - **Build output directory（构建输出目录）**：`/`（或留空代表根目录）
3. 点击 **Save and Deploy**。

---

## 绑定自定义子域名（`prompt.ltydaydayup.xyz` · 阿里云 DNS）

1. 进入 Cloudflare Pages 刚创建好的项目详情页，点击顶部 **Custom domains**（自定义域）选项卡。
2. 点击 **Set up a custom domain**，输入 `prompt.ltydaydayup.xyz` 并确认。
3. 前往 **阿里云域名控制台 → 云解析 DNS → `ltydaydayup.xyz` → 添加记录**，按 Cloudflare 页面提示添加一条 CNAME 记录（与 `ai.ltydaydayup.xyz` 方式一致，免 ICP 备案）：
   - **记录类型**：`CNAME`
   - **主机记录**：`prompt`
   - **记录值**：`<你的项目名>.pages.dev`
4. 等待 SSL 证书签发完成（Cloudflare 状态变为 **Active**）后，即可通过 <https://prompt.ltydaydayup.xyz/> 访问。

---

## 如何更新模型定价与实验数据

### 1. 更新 `data/models.json`（模型定价）

项目已预置 **2026-12-08** 核对的 9 款主流模型实时定价（来源：TokenPulse 同步的 OpenRouter 实时模型接口快照，均已设为 `"verified": true`）。如需后续更新或新增模型，请按如下结构编辑：

```json
{
  "id": "gpt-4o-mini",
  "provider": "OpenAI",
  "name": "GPT-4o mini（示例写法）",
  "input_price_per_1m": 0.15,
  "cached_input_price_per_1m": 0.075,
  "output_price_per_1m": 0.60,
  "context_window": 128000,
  "source_url": "https://openai.com/api/pricing/",
  "last_verified": "2026-12-07",
  "verified": true
}
```

- 单位说明：`input_price_per_1m`、`cached_input_price_per_1m`、`output_price_per_1m` 均为 **每 100 万 Token 的美元价格（USD / 1M tokens）**。
- 若某模型不支持前缀缓存折扣，请保持 `"cached_input_price_per_1m": null`。
- 核对无误后务必将 `"verified"` 改为 `true`，界面会自动切换为绿色已核对标签。

### 2. 更新 `data/results.json`（课程实验结果）

完成评测脚本后，按如下结构替换 `records` 数组（支持多任务对比）：

```json
{
  "is_sample": false,
  "note": "《文本分析与大模型》课程实测结果（测试集 N=200）",
  "updated_at": "2026-12-07",
  "records": [
    {
      "task": "你的任务名称",
      "method": "原始提示词 (Baseline)",
      "compression_rate": 0,
      "metric_name": "F1",
      "quality_score": 0.90,
      "cost_per_1k_usd": 4.20
    }
  ]
}
```

- 替换为真实实验数据后，将 `"is_sample"` 设为 `false`，页面顶部的黄色“示例数据”警示横幅会自动隐藏。
- 若将 `"records"` 设为空数组 `[]`，`/results.html` 会优雅降级显示 `暂无数据`。

---

## 自测与扩展接口说明

- **浏览器单元测试**：访问 `/tests.html` 可在无任何测试框架的情况下直接验证保护区、重复句合并、质量守护、Diff 重建、分词与成本计算。
- **新增优化规则**：在 `js/rules/` 下新建模块并按 `{ id, name, description, defaultEnabled, riskLevel, apply(text, ctx) }` 导出，再加入 `js/rules/index.js` 的 `ALL_RULES` 数组即可。
- **预留扩展接口**：`js/extensions.js` 已预留 `LLMRewriterExtension`（自带 API Key 语义改写）与 `LogClusterAnalyzerExtension`（请求日志公共前缀聚类）类定义，待后续课程拓展或解锁对应权限时接入。
