# PromptSlim 课程定量评测框架（`eval/`）

本目录提供零第三方依赖（纯 Node.js 22+ ESM）的可复现实验流水线，直接复用前端的 `js/rules/index.js`、`js/quality-guard.js` 与 `js/tokenizer.js`，保证**网页演示效果与课程报告实验数据 100% 同源可复现**。

## 1. 离线静态评测（零 API 成本，随时可跑）

实测各任务 × 四档策略（Baseline / 保守档 / 均衡档 / 激进档）的真实 `o200k_base` Token 压缩率、**实体与约束保留率（EPR）**、**本地压缩耗时（ms）**与理论千次成本：

```powershell
cd D:\prompt-slimmer
node eval/run-eval.mjs --mode=dry --model-id=openai/gpt-4.1-mini
```

## 2. 在线真实大模型评测（自动生成 `data/results.json`）

支持任意 OpenAI 兼容接口（OpenAI、DeepSeek、OpenRouter 等），固定 `temperature=0` 以保证实验可复现。API Key 仅通过当前终端环境变量传入，**绝不写入代码仓库**：

```powershell
cd D:\prompt-slimmer
$env:OPENAI_API_KEY="你的API_KEY"
$env:OPENAI_BASE_URL="https://api.deepseek.com/v1"
node eval/run-eval.mjs --mode=live --model=deepseek-chat --model-id=deepseek/deepseek-v4.1-flash-1017 --write-results
```

完成后，`data/results.json` 会自动写入真实评测结果并将 `"is_sample"` 更新为 `false`，打开 `/results.html` 即可看到真实实验曲线与柱状图。

## 3. 扩充评测集与加入 LLMLingua-2 对照

- **扩充样本数**：直接编辑 `eval/datasets/benchmark.json` 中各任务的 `items` 数组（建议正式报告前扩充至每任务 30–50 条）。
- **加入神经网络基线对比**：可用 Python 运行 `llmlingua`（`LLMLingua-2`）对同一批 `benchmark.json` 样本生成压缩后文本并跑同一模型，将结果追加到 `data/results.json` 的 `records` 中，即可在 `/results.html` 同屏对比“零推理开销规则法 vs 神经网络压缩器”。
