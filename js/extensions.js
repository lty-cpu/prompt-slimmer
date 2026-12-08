/**
 * 预留未来扩展接口（本次课程演示 MVP 暂不实现具体业务逻辑）
 * 1) 用户自带 API Key（BYOK）的模型改写器
 * 2) 批量请求日志聚类与公共前缀提取分析器
 */

/**
 * @typedef {Object} BYOKRewriteRequest
 * @property {string} prompt        待改写的原始提示词
 * @property {string} apiKey        用户本地填入的 API Key（仅存于内存，不落盘）
 * @property {string} baseUrl       OpenAI 兼容接口地址
 * @property {string} model         用于改写的目标模型名
 * @property {'balanced'|'aggressive'} mode 改写强度
 */

/**
 * 扩展接口 ①：BYOK（自带 API Key）LLM 语义改写插件契约
 */
export class LLMRewriterExtension {
  constructor() {
    this.id = 'byok-llm-rewriter';
    this.name = '自带 API Key 语义改写（预留接口）';
    this.implemented = false;
  }

  /**
   * 语义级压缩改写（需在显式允许外连的模型接口时实现）
   * @param {BYOKRewriteRequest} _request
   * @returns {Promise<{ rewrittenPrompt: string, notes: string[] }>}
   */
  async rewrite(_request) {
    throw new Error(
      '扩展接口尚未实现：按当前纯本地隐私模式设计，所有外连网络请求均被 CSP 禁止，暂不启用 BYOK LLM 改写。',
    );
  }
}

/**
 * @typedef {Object} PromptLogEntry
 * @property {string} id
 * @property {string} prompt
 * @property {string} [timestamp]
 * @property {number} [inputTokens]
 */

/**
 * 扩展接口 ②：请求日志聚类分析与公共系统前缀挖掘契约
 */
export class LogClusterAnalyzerExtension {
  constructor() {
    this.id = 'log-cluster-analyzer';
    this.name = '请求日志聚类分析（预留接口）';
    this.implemented = false;
  }

  /**
   * 对历史请求日志进行前缀/模板聚类，识别可复用的 Prompt Cache 公共片段
   * @param {PromptLogEntry[]} _logs
   * @returns {Promise<{ clusters: Array<{ template: string, count: number, estimatedCacheGain: number }> }>}
   */
  async analyzeClusters(_logs) {
    throw new Error(
      '扩展接口尚未实现：该接口预留给后续“多日志公共前缀聚类与自动提取”实验扩展使用。',
    );
  }
}

export const EXTENSION_REGISTRY = [
  new LLMRewriterExtension(),
  new LogClusterAnalyzerExtension(),
];
