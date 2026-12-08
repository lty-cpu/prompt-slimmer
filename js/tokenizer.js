/**
 * 分词与 Token 统计模块
 * - OpenAI 系列模型使用本地离线引入的 gpt-tokenizer (o200k_base BPE) 精确计算
 * - 其他厂商模型在浏览器纯本地环境无对应官方词表，使用经验比例系数估算，并在界面明确标注“估算”
 */

import { countTokens } from '../vendor/gpt-tokenizer-o200k.esm.js';

/**
 * 各模型厂商相对于 o200k_base 的 Token 换算比例配置
 * 说明：仅作为浏览器本地无对应官方词表时的教学近似估算
 */
export const PROVIDER_RATIOS = {
  OpenAI: { ratio: 1.0, exact: true, encodingLabel: 'o200k_base 精确' },
  Anthropic: { ratio: 1.08, exact: false, encodingLabel: '估算 (×1.08)' },
  Google: { ratio: 0.96, exact: false, encodingLabel: '估算 (×0.96)' },
  DeepSeek: { ratio: 1.02, exact: false, encodingLabel: '估算 (×1.02)' },
  Qwen: { ratio: 0.95, exact: false, encodingLabel: '估算 (×0.95)' },
};

/**
 * 统计字符串字符数
 * @param {string} text
 * @returns {number}
 */
export function countChars(text) {
  return text ? text.length : 0;
}

/**
 * 使用 OpenAI o200k_base 精确统计 Token 数
 * @param {string} text
 * @returns {number}
 */
export function countOpenAITokens(text) {
  if (!text) return 0;
  return countTokens(text);
}

/**
 * 根据厂商返回精确或估算的 Token 数及标注信息
 * @param {string} text
 * @param {string} provider
 * @returns {{ tokens: number, exact: boolean, ratio: number, encodingLabel: string }}
 */
export function estimateTokensForProvider(text, provider = 'OpenAI') {
  const baseTokens = countOpenAITokens(text);
  const config = PROVIDER_RATIOS[provider] || {
    ratio: 1.0,
    exact: false,
    encodingLabel: '估算 (×1.00)',
  };

  if (config.exact) {
    return {
      tokens: baseTokens,
      exact: true,
      ratio: 1.0,
      encodingLabel: config.encodingLabel,
    };
  }

  return {
    tokens: baseTokens === 0 ? 0 : Math.max(1, Math.round(baseTokens * config.ratio)),
    exact: false,
    ratio: config.ratio,
    encodingLabel: config.encodingLabel,
  };
}
