# PromptSlim（提示词瘦身）研究与设计日志

> 本日志完整记录《文本分析与大模型》课程项目从文献调研、架构权衡、规则迭代到评测实验设计的全过程，便于直接整理课程汇报文稿与答辩 PPT。

---

## 一、核心文献调研与理论定位（已核验 2023–2026 顶会/预印本）

### 1.1 参考文献清单

1. **Li, Y., Dong, B., Guerin, F., & Lin, C. (2023).** *Compressing Context to Enhance Inference Efficiency of Large Language Models* (Selective Context). **EMNLP 2023**.
   - **核心思想**：利用小语言模型计算词/短语级自信息量（Self-Information），剔除低信息量冗余片段以降低显存与推理延迟。
   - **与本项目关系**：提供信息论视角下的经典压缩基线；启发我们在纯前端实现无模型开销的**字符熵 + 实词密度**局部冗余度诊断。
2. **Pan, Z., Wu, Q., Jiang, H., Xia, M., Luo, X., Zhang, J., Lin, Q., Rühle, V., Yang, Y., Lin, C.-Y., Zhao, H. V., Qiu, L., & Zhang, D. (2024).** *LLMLingua-2: Data Distillation for Efficient and Faithful Task-Agnostic Prompt Compression*. **Findings of ACL 2024**.
   - **核心思想**：将提示词压缩建模为双向小模型上的 Token 分类任务，通过 GPT-4 数据蒸馏实现通用、保真的硬提示词（Hard Prompt）抽取式压缩。
   - **与本项目关系**：当前最主流的神经网络硬压缩对比基线（适合作为课程定量评测中的进阶对照）。
3. **Gim, I., Chen, G., Lee, S.-S., Sarda, N., Khandelwal, A., & Zhong, L. (2024).** *Prompt Cache: Modular Attention Reuse for Low-Latency Inference*. **MLSys 2024**.
   - **核心思想**：复用跨请求共享静态前缀的 KV-Cache 状态，避免重复计算 $O(N^2)$ Prefill 阶段，从而降低 TTFT 延迟与算力消耗。
   - **与本项目关系**：构成“缓存友好性检查（固定指令前置、动态 `{{变量}}` 后置）”的系统理论基础。
4. **Li, Z., Liu, Y., Su, Y., & Collier, N. (2025).** *Prompt Compression for Large Language Models: A Survey*. **NAACL 2025** (University of Cambridge).
   - **核心思想**：建立提示词压缩的标准分类学——**Hard Prompt（可读自然语言删减/改写）** 与 **Soft Prompt（连续隐向量/伪 Token）**。
   - **与本项目关系**：明确界定 PromptSlim 的研究坐标——面向黑盒 API 与个人开发者的 **Hard Prompt 可解释、零推理开销前端压缩工作台**。
5. **Łajewska, W., Hardalov, M., Aina, L., John, N. A., Su, H., & Màrquez, L. (2025).** *Understanding and Improving Information Preservation in Prompt Compression for LLMs*. **Findings of EMNLP 2025**.
   - **核心思想**：指出无约束 Token 剪枝极易破坏关键命名实体与数值约束，主张在下游准确率之外显式评估**上下文忠实度**与**细粒度信息/实体保留率**。
   - **与本项目关系**：直接支撑本项目的**保护区哨兵机制（Protected Spans）**与**质量守护（Quality Guard + 实体与约束保留率 EPR）**设计。
6. **Dobariya, O., & Kumar, A. (2025).** *Mind Your Tone: Investigating How Prompt Politeness Affects LLM Accuracy*. **arXiv preprint (2025)**.
   - **核心思想**：实证评估不同礼貌程度提示词对大模型准确率的影响，发现过度礼貌与寒暄填充并不能稳定带来性能提升，反而增加 Token 冗余与语义噪声。
   - **与本项目关系**：直接支持本项目的**中英文客套话清理规则**。
7. **Ma, J., et al. (2026).** *Every Time I Hire a Linguist, Inference Costs Go Down: On Linguistic Rules as Effective Prompt Compressors*. **EMNLP 2026**.
   - **核心思想**：针对神经压缩器在推理前需额外跑小模型（增加延迟与算力）的痛点，系统研究纯 CPU 侧确定性语言学规则（词法、句法、篇章）作为压缩器；发现压缩比升高时会自然从**细粒度词剪枝**过渡到**句子/块级抽取**。
   - **与本项目关系**：为 PromptSlim 的**零模型开销浏览器本地规则引擎**及**保守 / 均衡 / 激进三档压缩策略**提供最直接的前沿顶会支撑。

---

## 二、关键技术决策与讨论权衡记录（答辩亮点）

### 决策 1：隐私边界与 CSP 的实测冲突解决（`connect-src 'none'` vs `connect-src 'self'`）
- **初始想法**：在 `_headers` 中设置 `connect-src 'none'` 彻底禁用浏览器内所有网络请求 API。
- **Chrome 实测发现**：在真实无头 Chrome 下实测验证，`connect-src 'none'` 不仅拦截外域请求，还会同时拦截同源 `fetch('./data/models.json')` 和 ES Module JSON 导入 `import(..., { with: { type: 'json' } })`。
- **最终方案**：采用 `default-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'`，同时将 `gpt-tokenizer` 与 `Chart.js` 全量离线打包进 `/vendor`。
- **学术与工程意义**：纯静态托管站点（Cloudflare Pages）无后端接收接口，`'self'` 既保证标准 `fetch` 干净读取本地 JSON 配置，又在浏览器安全沙盒层彻底封死向任何第三方外传提示词的通道。

### 决策 2：为什么暂缓/拒绝“拍脑袋式 Prompt Cache 省钱重排估算”（方向 C 的严谨性反思）
- **原提议（方向 C）**：为“缓存友好性检查”加入一键重排预览，并直接联动成本面板估算“把 `{{变量}}` 移到末尾可节省多少月费”。
- **讨论后发现的严谨性风险**：
  1. 各厂商前缀缓存存在**硬性最小长度门槛与分块粒度**（例如 OpenAI 通常要求 ≥ 1,024 tokens 且按 128-token 块对齐，Anthropic 需显式 `cache_control` 且门槛 1,024–2,048 tokens，且存在 5 分钟–1 小时的 TTL 过期窗口）。
  2. 对课堂常见的 200–500 tokens 短提示词，即使把 `{{变量}}` 移到末尾，在真实线上也**不会触发任何缓存折扣**；若界面给出“重排后可省 40% 费用”的预测，属于**缺乏校准的误导性负提升**。
  3. 此外，自动重排段落可能破坏提示词原有的上下文指代逻辑。
- **最终决定**：**暂缓方向 C**，坚持让 `cache-friendly` 规则保持**只检不改的结构性提醒**；若未来要上线缓存收益预测，必须先针对各厂商的最小前缀阈值、块大小和真实线上调用日志做严格建模与误差验证。

### 决策 3：合并近似重复句的保护区门控 & JSON 压缩的语义等价校验
- **问题 1**：字符 2-gram Jaccard 在阈值 0.65 下，可能把 `"第一阶段限 200 字"` 与 `"第二阶段限 500 字"` 判为近似句而误删后者。
  - **解法**：在 `dedup-sentences.js` 合并前加入**保护区实体差集门控**——只要候选待删句包含已保留句中没有的数字、变量、URL、引号或代码，一律拒绝合并。
- **问题 2**：开启“紧凑 JSON 格式化”规则后，合法 JSON 代码块去掉了换行与缩进，字符级字符串比对会误报“代码块已改变”。
  - **解法**：`json-compact.js` 仅对 `JSON.parse()` 合法的 ` ```json ` 块执行紧凑序列化；`quality-guard.js` 对 JSON 代码块增加**解析后语义等价比对**，既不误报，又能捕获任何键值篡改。

---

## 三、系统迭代演进记录

### v0.1（MVP 基线）
- 搭建零框架纯静态架构（`index.html` / `results.html` / `about.html` / `tests.html`）。
- 离线集成 `gpt-tokenizer@4.1.2`（`o200k_base` 精确计数）与 `Chart.js@4.6.3`。
- 实现 5 条基础规则、Unicode 私有区哨兵保护区、词级 LCS Diff 单处勾选、4 类质量守护、9 款核对模型（2026-12-08 OpenRouter 实时快照）成本对照与 15 项浏览器单测。

### v0.2（学术与工程深化：落实方向 A + B + D）
1. **方向 A（规则升级与文本信息密度分析）**：
   - 新增 **规则：句式精简等价替换（`phrase-compress.js`）**，覆盖中英文常见啰嗦指令短语（如 `"以 JSON 格式返回结果，不要包含任何额外解释"` → `"仅输出 JSON"`、`"due to the fact that"` → `"because"`）。
   - 新增 **规则：紧凑 JSON 代码块格式化（`json-compact.js`）**，仅压缩语法合法的 JSON 块，默认关闭（激进档开启）。
   - 新增 **三档一键压缩预设（保守 / 均衡 / 激进）**，直接呼应 EMNLP 2026 关于“轻度删词 → 重度删块”压缩行为跃迁的结论。
   - 新增 **纯本地信息密度分析模块（`js/info-density.js`）**：基于字符香农熵、非虚词/实词密度与跨句 2-gram 重叠度，为每句话计算 0–100 信息密度分，标出 Top 3 疑似冗余句。
2. **方向 B（保护区与质量守护学术化升级）**：
   - 保护与校验维度从 4 类扩展至 **6 类**：新增 **强约束否定词**（`不得 / 禁止 / 必须 / MUST NOT / NEVER / ONLY` 等）与 **技术标识符**（`snake_case / camelCase / HTTP 500 / OWASP-TOP10` 等）。
   - 输出量化指标 **实体与约束保留率（EPR, Entity & Constraint Preservation Rate）**，直接对标 Łajewska et al. (EMNLP 2025 Findings)。
3. **方向 D（可复现课程评测框架 `eval/`）**：
   - 构建零外部依赖 Node.js 评测流水线 `eval/run-eval.mjs` + 3 任务标注样例集 `eval/datasets/benchmark.json`。
   - 支持 **离线静态评测（`--mode=dry`）** 实测压缩率、EPR、压缩耗时（< 2ms）与理论成本，以及 **在线真实 API 评测（`--mode=live`）** 实测下游准确率/F1 并一键生成真实 `data/results.json`。

---

## 四、课程定量评测实验设计方案（对应 `eval/` 与 `results.html`）

### 4.1 评测任务与指标
| 任务 | 测评能力 | 自动化客观指标 |
|---|---|---|
| **T1. 结构化信息抽取** | 严格 JSON 字段提取与数值保真 | 字段级精确匹配率（Exact Match / Field F1） |
| **T2. 代码缺陷分类** | 技术指令遵循与标签准确率 | 分类准确率（Accuracy） / 宏平均 F1 |
| **T3. 约束条件核验与摘要** | 否定约束遵循与关键事实保留 | 关键事实召回率（Fact Recall） + 格式合规率 |

### 4.2 对比方法（消融与档位设计）
1. **Baseline**：原始未压缩的冗余提示词（含客套语、重复约束、缩进 JSON 示例、3-shot 示例）。
2. **PromptSlim-保守档**：仅空白标点清理 + 客套话过滤。
3. **PromptSlim-均衡档**：保守档 + 句式精简替换 + 重复/近似句合并（Jaccard 0.72）。
4. **PromptSlim-激进档**：均衡档 + 紧凑 JSON 格式化 + 精简 Few-Shot（保留 1-shot，Jaccard 0.65）。
5. *（可选扩展对照）* **LLMLingua-2**：使用离线 Python 跑同一测试集，对比“规则零延迟法 vs 神经网络压缩器”的压缩耗时与实体保留率（EPR）。

### 4.3 统一度量维度
- **Token 压缩率**：$(T_{\text{before}} - T_{\text{after}}) / T_{\text{before}}$（基于 `o200k_base`）
- **实体与约束保留率（EPR）**：优化后保留的受保护实体与强约束词占原文比例（%）
- **压缩延迟开销**：本地规则平均耗时（ms/条），用于论证“零模型前向推理开销”
- **下游任务质量**：F1 / Accuracy / 关键事实召回率
- **经济成本**：每 1,000 次调用 API 成本（USD）及相对 Baseline 节省比例

---

## 五、课堂汇报文稿与 PPT 提纲建议（8–10 页）

1. **P1 封面**：提示词瘦身（PromptSlim）— 基于确定性语言学规则与实体守护的纯本地提示词压缩系统。
2. **P2 痛点与问题定义**：为什么开发者提示词普遍存在 20–45% 冗余？为什么敏感业务 Prompt 不敢贴到第三方在线优化网站？（引出“隐私零外传 + 零推理延迟”双目标）。
3. **P3 相关工作与理论定位**：一图展示 Hard vs Soft Prompt（NAACL 2025 Survey），对比 Selective Context / LLMLingua-2（神经压缩，需额外模型开销且易伤实体）与纯规则零推理压缩（EMNLP 2026）。
4. **P4 系统架构与安全设计**：纯静态 ES Modules + 本地 `/vendor` + `_headers` CSP 策略（顺带讲一句 Chrome 实测 `connect-src 'none'` 与 `'self'` 的权衡，体现真实工程深度）。
5. **P5 核心算法设计（一）— 规则流水线与信息密度**：保护区哨兵机制、2-gram Jaccard 去重 + 保护区差集门控、中英句式等价压缩、三档预设与本地字符熵/实词密度诊断。
6. **P6 核心算法设计（二）— 质量守护与严谨性边界**：6 类受保护实体 + EPR 量化指标（对标 EMNLP 2025）；重点分享**为什么我们主动拒绝“未经校准的缓存省钱估算”**（展示科研严谨性）。
7. **P7 现场 Live Demo（3 分钟）**：切到浏览器演示中文/混合示例 → 切换保守/均衡/激进档 → 展示词级 Diff 单处拒绝实时回算 → 展示 EPR 守护与多模型成本表。
8. **P8 定量实验结果（`results.html` 图表）**：展示压缩率–质量曲线、成本节省柱状图、EPR 对比与 <2ms 本地压缩耗时。
9. **P9 局限性与未来工作**：规则压缩对深度同义改写的边界、已预留的 BYOK 语义改写接口与请求日志前缀聚类接口、未来基于真实线上日志的缓存阈值校准模型。
