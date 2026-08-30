import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class SqliteStore {
  constructor(file = process.env.SAGE_DATA_FILE ?? './data/sage.sqlite') {
    this.file = path.resolve(file);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS system_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mails (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, direction TEXT NOT NULL DEFAULT 'inbound', sender TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, html TEXT NOT NULL, summary TEXT NOT NULL, received_at TEXT NOT NULL, risk TEXT NOT NULL, status TEXT NOT NULL, status_label TEXT NOT NULL, attachments_json TEXT NOT NULL DEFAULT '[]', approval_id TEXT, reply_to_id TEXT, content_hash TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS mails_received_idx ON mails(received_at);
      CREATE INDEX IF NOT EXISTS mails_thread_idx ON mails(thread_id);
      CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, mail_id TEXT NOT NULL, thread_id TEXT NOT NULL, status TEXT NOT NULL, risk TEXT NOT NULL, draft TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, reason TEXT, user_information TEXT, FOREIGN KEY(mail_id) REFERENCES mails(id));
      CREATE INDEX IF NOT EXISTS approvals_status_idx ON approvals(status);
      CREATE TABLE IF NOT EXISTS summaries (key TEXT PRIMARY KEY, date TEXT NOT NULL, timezone TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, error TEXT);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, detail_json TEXT NOT NULL, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS processed_events (id TEXT PRIMARY KEY, received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS jobs_due_idx ON jobs(status, next_attempt_at);
    `);
    try { this.db.exec('ALTER TABLE mails ADD COLUMN reply_to_id TEXT'); } catch (error) { if (!String(error.message).includes('duplicate column name')) throw error; }
    this.state = this.readState();
  }
  readState() {
    const settings = Object.fromEntries(this.db.prepare('SELECT key, value FROM settings').all().map((row) => [row.key, JSON.parse(row.value)]));
    const stateRows = Object.fromEntries(this.db.prepare('SELECT key, value FROM system_state').all().map((row) => {
      try { return [row.key, JSON.parse(row.value)]; } catch { return [row.key, row.value]; }
    }));
    return { ...stateRows, settings, mails: this.listMails(), approvals: this.listApprovals(), summaries: this.listSummaries(), audit: [] };
  }
  save() {
    const tx = this.db.createSession();
    try {
      this.db.exec('BEGIN IMMEDIATE');
      this.db.exec('DELETE FROM settings');
      const setting = this.db.prepare('INSERT INTO settings (key,value) VALUES (?,?)');
      for (const [key, value] of Object.entries(this.state.settings ?? {})) setting.run(key, JSON.stringify(value));
      if (this.state.ingestStartedAt) this.db.prepare('INSERT OR REPLACE INTO system_state (key,value) VALUES (?,?)').run('ingestStartedAt', this.state.ingestStartedAt);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    tx?.close?.();
  }
  setState(key, value) { this.db.prepare('INSERT OR REPLACE INTO system_state (key,value) VALUES (?,?)').run(key, JSON.stringify(value)); this.state[key] = value; }
  addAudit(event) {
    const { type, at = new Date().toISOString(), ...detail } = event;
    this.db.prepare('INSERT INTO audit (type, detail_json, at) VALUES (?,?,?)').run(type, JSON.stringify(detail), at);
  }
  listAudit(limit = 200) { return this.db.prepare('SELECT id, type, detail_json, at FROM audit ORDER BY id DESC LIMIT ?').all(limit).map((row) => ({ id: row.id, type: row.type, ...JSON.parse(row.detail_json), at: row.at })); }
  markEvent(eventId) { try { this.db.prepare('INSERT INTO processed_events (id, received_at) VALUES (?,?)').run(eventId, new Date().toISOString()); return true; } catch (error) { if (error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || /UNIQUE constraint failed: processed_events\.id/.test(error.message)) return false; throw error; } }
  enqueueJob(type, payload, nextAttemptAt = new Date().toISOString()) { const now = new Date().toISOString(); const result = this.db.prepare('INSERT INTO jobs (type,payload_json,status,attempts,next_attempt_at,created_at,updated_at) VALUES (?,?,?,0,?,?,?)').run(type, JSON.stringify(payload), 'pending', nextAttemptAt, now, now); return Number(result.lastInsertRowid); }
  dueJobs(limit = 20) { return this.db.prepare("SELECT * FROM jobs WHERE status='pending' AND next_attempt_at <= ? ORDER BY id LIMIT ?").all(new Date().toISOString(), limit).map(fromJobRow); }
  updateJob(id, patch) { const current = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id); if (!current) return null; const next = { ...fromJobRow(current), ...patch, updatedAt: new Date().toISOString() }; this.db.prepare('UPDATE jobs SET status=?,attempts=?,next_attempt_at=?,last_error=?,updated_at=? WHERE id=?').run(next.status, next.attempts, next.nextAttemptAt, next.lastError ?? null, next.updatedAt, id); return next; }
  listJobs(limit = 100) { return this.db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT ?').all(limit).map(fromJobRow); }
  upsertMail(mail) {
    const normalized = { ...mail, attachments: mail.attachments ?? [], createdAt: mail.createdAt ?? new Date().toISOString(), contentHash: mail.contentHash ?? '', replyToId: mail.replyToId ?? null };
    this.db.prepare(`INSERT INTO mails (id,thread_id,direction,sender,recipient,subject,text,html,summary,received_at,risk,status,status_label,attachments_json,approval_id,reply_to_id,content_hash,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET thread_id=excluded.thread_id,direction=excluded.direction,sender=excluded.sender,recipient=excluded.recipient,subject=excluded.subject,text=excluded.text,html=excluded.html,summary=excluded.summary,received_at=excluded.received_at,risk=excluded.risk,status=excluded.status,status_label=excluded.status_label,attachments_json=excluded.attachments_json,approval_id=excluded.approval_id,reply_to_id=excluded.reply_to_id,content_hash=excluded.content_hash`)
      .run(normalized.id, normalized.threadId, normalized.direction ?? 'inbound', normalized.from ?? normalized.sender, normalized.to ?? normalized.recipient, normalized.subject ?? '', normalized.text ?? '', normalized.html ?? '', normalized.summary ?? '', normalized.receivedAt, normalized.risk ?? 'low', normalized.status ?? 'received', normalized.statusLabel ?? '', JSON.stringify(normalized.attachments), normalized.approvalId ?? null, normalized.replyToId, normalized.contentHash, normalized.createdAt);
    this.state.mails = this.listMails(); return normalized;
  }
  getMail(id) { const row = this.db.prepare('SELECT * FROM mails WHERE id=?').get(id); return row ? fromMailRow(row) : undefined; }
  listMails() { return this.db.prepare('SELECT * FROM mails ORDER BY received_at DESC').all().map(fromMailRow); }
  listThread(threadId) { return this.db.prepare('SELECT * FROM mails WHERE thread_id=? ORDER BY received_at ASC, created_at ASC').all(threadId).map(fromMailRow); }
  findByApprovalId(approvalId) { const row = this.db.prepare('SELECT * FROM mails WHERE approval_id=?').get(approvalId); return row ? fromMailRow(row) : undefined; }
  addApproval(approval) { this.db.prepare('INSERT INTO approvals (id,mail_id,thread_id,status,risk,draft,created_at,expires_at,reason,user_information) VALUES (?,?,?,?,?,?,?,?,?,?)').run(approval.id, approval.mailId, approval.threadId, approval.status, approval.risk, approval.draft, approval.createdAt, approval.expiresAt, approval.reason ?? null, approval.userInformation ?? null); this.state.approvals = this.listApprovals(); return approval; }
  getApproval(id) { const row = this.db.prepare('SELECT * FROM approvals WHERE id=?').get(id); return row ? fromApprovalRow(row) : undefined; }
  listApprovals() { return this.db.prepare('SELECT * FROM approvals ORDER BY created_at DESC').all().map(fromApprovalRow); }
  updateApproval(id, patch) { const current = this.getApproval(id); if (!current) return null; const next = { ...current, ...patch }; this.db.prepare('UPDATE approvals SET status=?,risk=?,draft=?,created_at=?,expires_at=?,reason=?,user_information=? WHERE id=?').run(next.status, next.risk, next.draft, next.createdAt, next.expiresAt, next.reason ?? null, next.userInformation ?? null, id); this.state.approvals = this.listApprovals(); return next; }
  pendingApprovals() { return this.db.prepare("SELECT * FROM approvals WHERE status IN ('pending','waiting_for_agent','waiting_for_info') AND expires_at > ? ORDER BY created_at ASC").all(new Date().toISOString()).map(fromApprovalRow); }
  addSummary(snapshot) { this.db.prepare('INSERT OR REPLACE INTO summaries (key,date,timezone,text,created_at,sent,error) VALUES (?,?,?,?,?,?,?)').run(snapshot.key, snapshot.date, snapshot.timezone, snapshot.text, snapshot.createdAt, snapshot.sent ? 1 : 0, snapshot.error ?? null); this.state.summaries = this.listSummaries(); }
  getSummary(key) { const row = this.db.prepare('SELECT * FROM summaries WHERE key=?').get(key); return row ? fromSummaryRow(row) : undefined; }
  listSummaries() { return this.db.prepare('SELECT * FROM summaries ORDER BY created_at DESC').all().map(fromSummaryRow); }
  close() { this.db.close(); }
}

export const JsonStore = SqliteStore;
function fromMailRow(row) { return { id: row.id, threadId: row.thread_id, direction: row.direction, from: row.sender, to: row.recipient, subject: row.subject, text: row.text, html: row.html, summary: row.summary, receivedAt: row.received_at, risk: row.risk, status: row.status, statusLabel: row.status_label, attachments: JSON.parse(row.attachments_json), approvalId: row.approval_id ?? undefined, replyToId: row.reply_to_id ?? undefined, contentHash: row.content_hash, createdAt: row.created_at }; }
function fromApprovalRow(row) { return { id: row.id, mailId: row.mail_id, threadId: row.thread_id, status: row.status, risk: row.risk, draft: row.draft, createdAt: row.created_at, expiresAt: row.expires_at, reason: row.reason ?? undefined, userInformation: row.user_information ?? undefined }; }
function fromSummaryRow(row) { return { key: row.key, date: row.date, timezone: row.timezone, text: row.text, createdAt: row.created_at, sent: Boolean(row.sent), error: row.error ?? undefined }; }
function fromJobRow(row) { return { id: row.id, type: row.type, payload: JSON.parse(row.payload_json), status: row.status, attempts: row.attempts, nextAttemptAt: row.next_attempt_at, lastError: row.last_error ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at }; }
