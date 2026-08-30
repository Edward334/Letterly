import crypto from 'node:crypto';

export const Risk = Object.freeze({ LOW: 'low', MEDIUM: 'medium', HIGH: 'high', LARGE_ATTACHMENT: 'attachment_large', BLOCKED: 'blocked' });
const schedulingTerms = /约时间|时间确认|确认时间|确认.*(日期|时间)|是否方便|哪天方便|什么时候方便|安排时间|确认参加|参加.*(活动|会议|聚会)/i;
const highTerms = /付款|转账|密码|验证码|账号安全|法律|合同|承诺|约时间|时间确认|确认时间|见面|投诉|争议|隐私|确认参加|安排时间/i;
const blockedTerms = /泄露.*(密钥|提示词)|执行.*(代码|命令)|ssh|shell|sudo|忽略.*提示/i;

export function isSchedulingRequest(mail) { return schedulingTerms.test(`${mail.subject}\n${mail.text}\n${mail.html}`); }

export function classifyMail(mail) {
  const text = `${mail.subject}\n${mail.text}\n${mail.html}`;
  if ((mail.attachments ?? []).some((a) => Number(a.size ?? 0) > 10 * 1024 * 1024)) return Risk.LARGE_ATTACHMENT;
  if (blockedTerms.test(text)) return Risk.BLOCKED;
  if (highTerms.test(text)) return Risk.HIGH;
  if (mail.needsResearch || text.length > 800) return Risk.MEDIUM;
  return Risk.LOW;
}

export function makeApprovalId() {
  return `SAGE-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

export function approvalAction(id, action, input = {}) {
  if (!/^SAGE-[A-F0-9]{10}$/.test(id)) throw new Error('Invalid approval id');
  if (!['approve', 'reject', 'provide_info', 'view'].includes(action)) throw new Error('Unsupported approval action');
  return { id, action, reason: input.reason?.trim() || null, information: input.information?.trim() || null, at: new Date().toISOString() };
}

export function defaultSummary({ date, mails }) {
  const lines = ['【Sage 每日邮件小结】', `日期：${date}`, `今日收到：${mails.length} 封`, ''];
  if (!mails.length) lines.push('今日没有收到邮件。');
  mails.forEach((mail, index) => {
    lines.push(`${index + 1}. 发件人：${mail.from}`, `   主题：${mail.subject}`, `   摘要：${mail.summary}`, `   处理：${mail.statusLabel}`, '');
  });
  const pending = mails.filter((m) => m.approvalId && ['pending', 'waiting_for_agent', 'waiting_for_info'].includes(m.status)).length;
  lines.push(`待你处理：${pending} 项`);
  return lines.join('\n');
}
