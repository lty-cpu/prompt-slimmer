#!/usr/bin/env node
/**
 * PromptSlim 课程定量评测脚本（零外部依赖，直接复用前端同一套规则与计费代码）
 *
 * 使用示例：
 *   1) 离线静态评测（零 API 费用，实测压缩率 / EPR / 压缩耗时 / 理论千次成本）：
 *      node eval/run-eval.mjs --mode=dry
 *
 *   2) 在线真实模型评测并导出到 data/results.json：
 *      $env:OPENAI_API_KEY="sk-..."
 *      $env:OPENAI_BASE_URL="https://api.openai.com/v1"   # 可替换为 DeepSeek / OpenRouter 兼容地址
 *      node eval/run-eval.mjs --mode=live --model=gpt-4.1-mini --model-id=openai/gpt-4.1-mini --write-results
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runQualityGuard } from '../js/quality-guard.js';
import { COMPRESSION_PRESETS, runOptimizationPipeline } from '../js/rules/index.js';
import { countOpenAITokens } from '../js/tokenizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {
    mode: 'dry',
    dataset: path.join(__dirname, 'datasets', 'benchmark.json'),
    modelId: 'openai/gpt-4.1-mini',
    model: 'gpt-4.1-mini',
    expectedOutputTokens: 120,
    writeResults: false,
  };

  for (const raw of argv) {
    if (raw === '--write-results') args.writeResults = true;
    else if (raw.startsWith('--mode=')) args.mode = raw.slice('--mode='.length);
    else if (raw.startsWith('--dataset=')) args.dataset = path.resolve(raw.slice('--dataset='.length));
    else if (raw.startsWith('--model-id=')) args.modelId = raw.slice('--model-id='.length);
    else if (raw.startsWith('--model=')) args.model = raw.slice('--model='.length);
    else if (raw.startsWith('--out-tokens=')) args.expectedOutputTokens = Number(raw.slice('--out-tokens='.length)) || 120;
  }
  return args;
}

const METHODS = [
  { name: '原始提示词 (Baseline)', presetKey: null },
  { name: 'PromptSlim-保守档', presetKey: 'conservative' },
  { name: 'PromptSlim-均衡档', presetKey: 'balanced' },
  { name: 'PromptSlim-激进档', presetKey: 'aggressive' },
];

/** 对单条文本执行指定档位压缩 */
function compressByMethod(promptText, presetKey) {
  if (!presetKey) {
    return {
      text: promptText,
      elapsedMs: 0,
      eprPercent: 100,
    };
  }
  const preset = COMPRESSION_PRESETS[presetKey];
  const pipeline = runOptimizationPipeline(promptText, {
    enabledMap: preset.enabledMap,
    dedupThreshold: preset.dedupThreshold,
    fewshotKeep: preset.fewshotKeep,
  });
  const guard = runQualityGuard(promptText, pipeline.optimizedText, {
    fewshotEnabled: Boolean(preset.enabledMap['fewshot-prune']),
    jsonCompactEnabled: Boolean(preset.enabledMap['json-compact']),
    pipelineWarnings: pipeline.warnings,
  });
  return {
    text: pipeline.optimizedText,
    elapsedMs: pipeline.elapsedMs,
    eprPercent: guard.eprPercent,
  };
}

/** 自动化任务质量打分器 */
function scoreResponse(evalType, outputText, gold) {
  const clean = String(outputText || '').trim();
  if (evalType === 'label_match') {
    const firstWord = clean.replace(/[`"']/g, '').trim().split(/\s+/)[0].toLowerCase();
    return firstWord === String(gold).toLowerCase() ? 1 : 0;
  }

  if (evalType === 'json_exact') {
    const jsonCandidate = clean.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    try {
      const parsed = JSON.parse(jsonCandidate);
      const keys = Object.keys(gold);
      let hits = 0;
      for (const k of keys) {
        const expected = gold[k];
        const actual = parsed[k];
        if (typeof expected === 'number') {
          if (Math.abs(Number(actual) - expected) < 1e-6) hits += 1;
        } else if (
          String(actual || '').trim().toLowerCase() === String(expected).trim().toLowerCase()
        ) {
          hits += 1;
        }
      }
      return keys.length > 0 ? hits / keys.length : 0;
    } catch {
      return 0;
    }
  }

  if (evalType === 'keyword_recall') {
    const required = Array.isArray(gold) ? gold : [];
    if (required.length === 0) return 1;
    let hits = 0;
    for (const kw of required) {
      if (clean.toLowerCase().includes(String(kw).toLowerCase())) hits += 1;
    }
    const lenBonus = clean.length <= 75 ? 1 : 0.85;
    return (hits / required.length) * lenBonus;
  }

  return 0;
}

/** 调用 OpenAI 兼容 Chat Completions 接口 */
async function callChatApi({ baseUrl, apiKey, model, prompt }) {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const started = performance.now();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`API 请求失败 HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const latencyMs = performance.now() - started;
  const content = data?.choices?.[0]?.message?.content || '';
  const usage = data?.usage || {};
  return {
    content,
    latencyMs,
    promptTokens: Number(usage.prompt_tokens) || countOpenAITokens(prompt),
    completionTokens: Number(usage.completion_tokens) || countOpenAITokens(content),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dataset = JSON.parse(await fs.readFile(args.dataset, 'utf8'));
  const models = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'data', 'models.json'), 'utf8'));
  const priceModel = models.find((m) => m.id === args.modelId) || models[0];

  const isLive = args.mode === 'live';
  const apiKey = process.env.OPENAI_API_KEY || '';
  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';

  if (isLive && !apiKey) {
    console.error('错误：--mode=live 需要设置环境变量 OPENAI_API_KEY（仅存于当前终端会话，绝不写入代码）。');
    process.exit(1);
  }

  console.log(`\n=== PromptSlim 课程评测 (${isLive ? 'LIVE 在线真实模型' : 'DRY 离线静态压缩与 EPR 评测'}) ===`);
  console.log(`计价基准模型: ${priceModel.name} ($${priceModel.input_price_per_1m}/1M in, $${priceModel.output_price_per_1m}/1M out)`);
  if (isLive) console.log(`调用接口: ${baseUrl} | 目标模型: ${args.model}`);

  const records = [];
  const reportRows = [];

  for (const taskDef of dataset.tasks) {
    for (const method of METHODS) {
      let sumBeforeTok = 0;
      let sumAfterTok = 0;
      let sumOutTok = 0;
      let sumCompressMs = 0;
      let sumEpr = 0;
      let sumScore = 0;
      let sumApiMs = 0;

      for (const item of taskDef.items) {
        const fullPrompt = taskDef.prompt_template.replace('{{input}}', item.input);
        const beforeTok = countOpenAITokens(fullPrompt);
        const compressed = compressByMethod(fullPrompt, method.presetKey);
        const afterTok = countOpenAITokens(compressed.text);

        sumBeforeTok += beforeTok;
        sumAfterTok += afterTok;
        sumCompressMs += compressed.elapsedMs;
        sumEpr += compressed.eprPercent;

        if (isLive) {
          const reply = await callChatApi({
            baseUrl,
            apiKey,
            model: args.model,
            prompt: compressed.text,
          });
          sumOutTok += reply.completionTokens;
          sumApiMs += reply.latencyMs;
          sumScore += scoreResponse(taskDef.eval_type, reply.content, item.gold);
        } else {
          sumOutTok += args.expectedOutputTokens;
        }
      }

      const n = Math.max(1, taskDef.items.length);
      const compressionRate =
        sumBeforeTok > 0 ? Number((((sumBeforeTok - sumAfterTok) / sumBeforeTok) * 100).toFixed(1)) : 0;
      const avgInTok = sumAfterTok / n;
      const avgOutTok = sumOutTok / n;
      const avgEpr = Number((sumEpr / n).toFixed(1));
      const avgCompressMs = Number((sumCompressMs / n).toFixed(2));
      const costPer1kUsd = Number(
        (
          ((avgInTok * 1000) / 1_000_000) * priceModel.input_price_per_1m +
          ((avgOutTok * 1000) / 1_000_000) * priceModel.output_price_per_1m
        ).toFixed(4),
      );

      const qualityScore = isLive ? Number((sumScore / n).toFixed(3)) : null;

      reportRows.push({
        任务: taskDef.task,
        方法: method.name,
        压缩率: `${compressionRate}%`,
        实体保留率EPR: `${avgEpr}%`,
        本地耗时ms: avgCompressMs,
        每千条成本USD: `$${costPer1kUsd}`,
        ...(isLive
          ? {
              [taskDef.metric_name]: qualityScore,
              平均API耗时ms: Math.round(sumApiMs / n),
            }
          : {}),
      });

      if (isLive) {
        records.push({
          task: taskDef.task,
          method: method.name,
          compression_rate: compressionRate,
          metric_name: taskDef.metric_name,
          quality_score: qualityScore,
          cost_per_1k_usd: costPer1kUsd,
          entity_preservation_rate: avgEpr,
          local_compress_ms: avgCompressMs,
        });
      }
    }
  }

  console.table(reportRows);

  if (args.writeResults) {
    if (!isLive) {
      console.warn('提示：为保证数据严谨，--write-results 仅在 --mode=live 获得真实模型质量分后才会覆盖 data/results.json。');
    } else {
      const outPath = path.join(ROOT_DIR, 'data', 'results.json');
      const payload = {
        is_sample: false,
        note: `实测数据（模型：${args.model}，样本数：每任务 ${dataset.tasks[0]?.items?.length || 0} 条，temperature=0）`,
        updated_at: new Date().toISOString().slice(0, 10),
        records,
      };
      await fs.writeFile(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
      console.log(`已将真实评测结果写入：${outPath}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
