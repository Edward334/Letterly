import http from 'node:http';
import { classifyMail, Risk, makeApprovalId, approvalAction, defaultSummary } from '@letterly/policy';
import { ProviderPool } from '@letterly/llm-provider';
import { JsonStore } from '@letterly/storage';
import { CloudMailClient } from '@letterly/cloud-mail-client';
import { QQBotClient } from '@letterly/qq-bot-client';

const port = Number(process.env.PORT ?? 8787);
const store = new JsonStore();
const pool = new ProviderPool(loadProviders());
const cloudMail = process.env.CLOUD_MAIL_TOKEN && process.env.CLOUD_MAIL_ACCOUNT_ID
  ? new CloudMailClient({ baseUrl: process.env.CLOUD_MAIL_BASE_URL ?? 'https://skymail.ink', token: process.env.CLOUD_MAIL_TOKEN, accountId: Number(process.env.CLOUD_MAIL_ACCOUNT_ID) })
  : null;
const qq = process.env.QQ_APP_ID && process.env.QQ_APP_SECRET && process.env.QQ_USER_OPENID
  ? new QQBotClient({ appId: process.env.QQ_APP_ID, appSecret: process.env.QQ_APP_SECRET })
  : null;
const initialSettings = { identityName: '简言（Sage）', discloseAi: true, voice: '自然、简洁，接近苍宿影平时的说话方式', summaryTime: process.env.SAGE_SUMMARY_TIME ?? '21:30', timezone: process.env.SAGE_TIMEZONE ?? 'Asia/Shanghai', autoReplyLow: true, autoReplyMedium: true, ...store.state.settings };
store.state.settings = initialSettings;
if (!store.state.ingestStartedAt) { store.state.ingestStartedAt = new Date().toISOString(); store.save(); }
let paused = Boolean(store.state.settings.paused);
let lastSummaryKey = null;

function loadProviders() {
  const configured = process.env.SAGE_PROVIDERS ? JSON.parse(process.env.SAGE_PROVIDERS) : [];
  return configured.length ? configured : [{ name: 'Demo provider', model: 'demo-model', baseUrl: 'https://example.invalid/v1', priority: 1, enabled: true }];
}

function seedDemo() {
  if (store.listMails().length || process.env.SAGE_DEMO === 'false') return;
  const now = new Date();
  const mails = [
    { id: 'mail-demo-1', threadId: 'thread-demo-1', from: 'hello@studio.example', to: 'sage@astryn.top', subject: '资料收到啦', text: '你好，想确认一下资料是否已经收到。', summary: '对方确认资料是否收到，属于不重要的信息沟通。', receivedAt: new Date(now - 3600000).toISOString(), status: 'replied', statusLabel: '已自动回复', attachments: [], risk: Risk.LOW, html: '<p>你好，想确认一下资料是否已经收到。</p>' },
    { id: 'mail-demo-2', approvalId: 'SAGE-DEAD000002', threadId: 'thread-demo-2', from: 'events@community.example', to: 'sage@astryn.top', subject: '下周活动时间确认', text: '请确认下周三下午是否方便参加活动。', summary: '对方希望确认下周三下午的活动时间，需要本人决定。', receivedAt: new Date(now - 1800000).toISOString(), status: 'pending', statusLabel: '待确认', attachments: [], risk: Risk.HIGH, html: '<p>请确认下周三下午是否方便参加活动。</p>' }
  ];
  for (const mail of mails) {
    store.upsertMail(mail);
    if (mail.status === 'pending') store.addApproval({ id: 'SAGE-DEAD000002', mailId: mail.id, threadId: mail.threadId, status: 'pending', risk: mail.risk, draft: '你好，我是苍宿影的 AI 助手简言（Sage）。这个时间需要苍宿影本人确认，我已经把信息转交给他。', createdAt: mail.receivedAt, expiresAt: new Date(now.getTime() + 86400000).toISOString() });
  }
  store.addAudit({ type: 'demo_seeded', detail: 'Seeded safe demo inbox' });
}
seedDemo();

function json(res, status, body) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(body)); }
function body(req) { return new Promise((resolve, reject) => { let raw = ''; req.on('data', (chunk) => { raw += chunk; if (raw.length > 1e6) reject(new Error('Payload too large')); }); req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); } }); req.on('error', reject); }); }
function publicMail(mail) { return { ...mail, html: undefined }; }
function mailForApproval(approval) { const mail = store.getMail(approval.mailId); return mail ? { approval, mail } : null; }
function dateInZone(date, timezone) { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date); }

function normalizeMail(raw) {
  const id = String(raw.emailId ?? raw.id);
  const attachments = (raw.attachments ?? []).map((attachment) => ({ filename: attachment.filename, size: Number(attachment.size ?? 0), contentType: attachment.contentType ?? 'application/octet-stream' }));
  const mail = { id, threadId: raw.threadId ?? `thread-${raw.sendEmail ?? raw.from ?? 'unknown'}`, from: raw.sendEmail ?? raw.from ?? 'unknown', to: raw.receiveEmail ?? raw.toEmail ?? 'sage@astryn.top', subject: raw.subject ?? '(无主题)', text: raw.text ?? raw.contentText ?? '', html: raw.content ?? raw.html ?? '', summary: raw.summary ?? `${raw.sendEmail ?? raw.from ?? '未知发件人'} 发来一封邮件：${raw.subject ?? '(无主题)'}`, receivedAt: raw.time ?? raw.receivedAt ?? new Date().toISOString(), attachments };
  mail.risk = classifyMail(mail);
  mail.status = mail.risk === Risk.LOW ? 'replied' : 'pending';
  mail.statusLabel = mail.risk === Risk.LOW ? '已自动回复' : '待确认';
  if (mail.risk === Risk.LARGE_ATTACHMENT) mail.summary = '包含超过 10 MB 的附件，已暂停读取，等待本人确认。';
  return mail;
}

async function ingestInbox() {
  let page = 1; let accepted = 0; let inspected = 0;
  while (page <= 20) {
    const response = await cloudMail.listInbox({ page, size: 50, full: 1 });
    const rows = response.data ?? response.list ?? response.records ?? [];
    if (!rows.length) break;
    inspected += rows.length;
    for (const raw of rows) {
      const mail = normalizeMail(raw);
      if (new Date(mail.receivedAt) <= new Date(store.state.ingestStartedAt) || store.getMail(mail.id)) continue;
      store.upsertMail(mail); accepted += 1;
      if (mail.status === 'pending') {
        const approval = { id: makeApprovalId(), mailId: mail.id, threadId: mail.threadId, status: 'pending', risk: mail.risk, draft: mail.risk === Risk.LARGE_ATTACHMENT ? '附件较大，需要经过苍宿影本人确认后才能继续处理。' : '你好，我是苍宿影的 AI 助手简言（Sage）。我会先协助整理信息，最终确认仍需要苍宿影本人确认。', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() };
        store.addApproval(approval); store.upsertMail({ ...mail, approvalId: approval.id });
      }
    }
    if (rows.length < 50) break;
    page += 1;
  }
  store.addAudit({ type: 'mail_poll', inspected, accepted });
  return { inspected, accepted };
}

async function sendDailySummary() {
  const timezone = store.state.settings.timezone ?? 'Asia/Shanghai';
  const date = dateInZone(new Date(), timezone); const key = `${date}:${timezone}`;
  if (lastSummaryKey === key) return;
  const mails = store.listMails().filter((mail) => dateInZone(new Date(mail.receivedAt), timezone) === date);
  const text = defaultSummary({ date, mails });
  const snapshot = { key, date, timezone, text, createdAt: new Date().toISOString(), sent: false };
  if (qq) { await qq.sendC2C(process.env.QQ_USER_OPENID, text); snapshot.sent = true; }
  store.state.summaries.push(snapshot); store.save(); store.addAudit({ type: 'daily_summary', key, sent: snapshot.sent }); lastSummaryKey = key;
  return snapshot;
}

async function runScheduledTasks() {
  const timezone = store.state.settings.timezone ?? 'Asia/Shanghai';
  const now = new Date(); const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const current = `${parts.find((part) => part.type === 'hour')?.value}:${parts.find((part) => part.type === 'minute')?.value}`;
  if (current === (store.state.settings.summaryTime ?? '21:30')) { try { await sendDailySummary(); } catch (error) { store.addAudit({ type: 'daily_summary_failed', error: error.message }); } }
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'OPTIONS') return json(res, 204, {});
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, paused, mail: cloudMail ? 'connected' : 'demo/polling', qq: qq ? 'configured' : 'ready after binding', llm: pool.health() });
    if (req.method === 'GET' && url.pathname === '/api/mails') return json(res, 200, { mails: store.listMails().map(publicMail), pending: store.pendingApprovals().length, paused });
    if (req.method === 'GET' && url.pathname.startsWith('/api/approvals/')) {
      const id = decodeURIComponent(url.pathname.split('/').pop());
      const approval = store.getApproval(id);
      if (!approval) return json(res, 404, { error: 'Approval not found' });
      return json(res, 200, mailForApproval(approval));
    }
    if (req.method === 'POST' && url.pathname === '/api/poll') {
      if (!cloudMail) return json(res, 200, { accepted: 0, message: 'Polling adapter is ready; configure Cloud-Mail credentials to ingest.' });
      const result = await ingestInbox();
      return json(res, 200, result);
    }
    if (req.method === 'POST' && url.pathname === '/api/pause') { paused = true; store.state.settings.paused = true; store.save(); store.addAudit({ type: 'pause' }); return json(res, 200, { paused }); }
    if (req.method === 'POST' && url.pathname === '/api/resume') { paused = false; store.state.settings.paused = false; store.save(); store.addAudit({ type: 'resume' }); return json(res, 200, { paused }); }
    if (req.method === 'POST' && url.pathname.startsWith('/api/approvals/')) {
      const id = decodeURIComponent(url.pathname.split('/').pop());
      const input = await body(req);
      const action = approvalAction(id, input.action, input);
      const approval = store.getApproval(id);
      if (!approval) return json(res, 404, { error: 'Approval not found' });
      if (!['pending', 'waiting_for_agent'].includes(approval.status) && action.action !== 'view') return json(res, 409, { error: 'Approval is no longer pending' });
      if (action.action === 'view') return json(res, 200, mailForApproval(approval));
      if (action.action === 'provide_info') {
        approval.status = 'waiting_for_agent'; approval.userInformation = action.information; approval.updatedAt = action.at; store.updateApproval(id, approval); store.addAudit({ type: 'approval_info', approvalId: id, information: action.information });
        return json(res, 200, { approval, message: 'Information recorded; agent will continue this thread.' });
      }
      approval.status = action.action === 'approve' ? 'approved' : 'rejected'; approval.reason = action.reason; approval.updatedAt = action.at; store.updateApproval(id, approval);
      const mail = store.getMail(approval.mailId); if (mail) store.upsertMail({ ...mail, status: approval.status, statusLabel: approval.status === 'approved' ? '已批准待发送' : '已拒绝' });
      store.addAudit({ type: `approval_${action.action}`, approvalId: id, reason: action.reason });
      return json(res, 200, { approval, message: approval.status === 'approved' ? 'Approved. Send worker will process this draft.' : 'Rejected and recorded.' });
    }
    if (req.method === 'GET' && url.pathname === '/api/summary') {
      const timezone = store.state.settings.timezone ?? 'Asia/Shanghai';
      const date = url.searchParams.get('date') ?? dateInZone(new Date(), timezone);
      const mails = store.listMails().filter((mail) => dateInZone(new Date(mail.receivedAt), timezone) === date);
      return json(res, 200, { date, timezone, time: store.state.settings.summaryTime ?? '21:30', text: defaultSummary({ date, mails }) });
    }
    if (req.method === 'GET' && url.pathname === '/api/settings') return json(res, 200, { ...store.state.settings, providers: pool.health().providers });
    if (req.method === 'PUT' && url.pathname === '/api/settings') {
      const input = await body(req); const allowed = ['identityName', 'discloseAi', 'voice', 'summaryTime', 'timezone', 'autoReplyLow', 'autoReplyMedium'];
      for (const key of allowed) if (input[key] !== undefined) store.state.settings[key] = input[key];
      store.save(); store.addAudit({ type: 'settings_updated', keys: Object.keys(input).filter((key) => allowed.includes(key)) }); return json(res, 200, store.state.settings);
    }
    return json(res, 404, { error: 'Not found' });
  } catch (error) { return json(res, 400, { error: error.message }); }
}

http.createServer(route).listen(port, () => console.log(`Sage gateway listening on http://localhost:${port}`));
setInterval(() => { runScheduledTasks().catch((error) => store.addAudit({ type: 'scheduled_task_failed', error: error.message })); }, 30_000);
