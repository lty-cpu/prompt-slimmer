/**
 * 内置课堂演示示例提示词（中文 / 英文 / 中英混合）
 * 每段示例刻意包含：重复空行、重复标点、客套填充语、完全与近似重复句、前置 {{变量}}、URL、数字、引号、代码块与多组 Few-Shot 示例
 */

export const SAMPLE_PROMPTS = {
  zh: `你好，非常感谢您的耐心解答和配合！请你务必仔细阅读以下要求并严格执行！！！

请根据用户需求文档 {{user_requirement}} 生成精简的接口验收清单。。。

麻烦你帮我仔细看一下以下约束条件：
- 所有字段必须标注数据类型，且总字数严格控制在 300 字以内。
- 所有字段都必须标注数据类型，总字数严格控制在 300 字以内。
- 超过 500 毫秒的接口延迟必须标红提示，准确率要求不低于 95%。
- 所有字段必须标注数据类型，且总字数严格控制在 300 字以内。
- 严格遵循格式规范 "JSON_STRICT_V2"，参考文档详见 https://spec.example.edu.cn/api/v2/guide 。

\`\`\`json
{
  "endpoint": "/api/v1/health",
  "timeout_ms": 500
}
\`\`\`

示例 1：
输入：登录接口需返回 token
输出：{"path": "/login", "status": 200}

示例 2：
输入：查询用户余额
输出：{"path": "/balance", "status": 200}

示例 3：
输入：提交课程实验报告
输出：{"path": "/report", "status": 201}

非常感谢你的帮助！！！请务必注意不要输出额外解释文字。`,

  en: `Thank you very much in advance for your help! Could you please kindly analyze {{customer_ticket}} and classify it carefully???


I would greatly appreciate your help with the following rules...

- Always assign exactly one label from "billing", "bug", or "feature".
- Always assign only one label from "billing", "bug", or "feature".
- Keep confidence score at least 85% and latency SLA under 250 ms.
- Always assign exactly one label from "billing", "bug", or "feature".
- Escalate P0 incidents via \`triggerEscalation(ticketId)\` and check https://docs.example.org/triage/sla before replying.

\`\`\`yaml
severity_levels: [P0, P1, P2]
max_retries: 3
\`\`\`

Example 1:
Input: Charged twice on invoice #8821
Output: {"label": "billing", "priority": "P1"}

Example 2:
Input: Export CSV crashes with HTTP 500
Output: {"label": "bug", "priority": "P0"}

Example 3:
Input: Add dark mode support to dashboard
Output: {"label": "feature", "priority": "P2"}

Please feel free to let me know if you need anything else!!! Thank you in advance.`,

  mixed: `您好，非常感谢您的配合！Could you please kindly help me review {{code_diff}} 并总结重点问题？？？


麻烦您帮我按照以下标准进行 Code Review 评估：
- 重点检查 SQL 注入、未校验输入和超过 100 行的超长函数。
- 重点检查 SQL 注入、未校验的输入以及超过 100 行的超长函数。
- 若命中高危问题，引用规范 "OWASP-TOP10-2025" 与文档 https://security.example.net/checklist#sql 。
- 重点检查 SQL 注入、未校验输入和超过 100 行的超长函数。
- 评估延迟预算应低于 120 ms，内存占用不超过 512 MB，核心规则不可删改 \`sanitizeInput(raw)\`。

\`\`\`python
def sanitize_query(user_id: int) -> str:
    return "SELECT id, name FROM users WHERE id = ?"
\`\`\`

Case 1:
Input: cursor.execute(f"SELECT * FROM t WHERE id={uid}")
Output: {"severity": "high", "issue": "SQL injection risk"}

Case 2:
Input: password = request.args.get("pwd")
Output: {"severity": "medium", "issue": "Sensitive param in URL query"}

Case 3:
Input: if len(items) > 1000: process_batch(items)
Output: {"severity": "low", "issue": "Consider pagination"}

Thanks in advance！万分感谢！`,
};
