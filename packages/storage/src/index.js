import fs from 'node:fs';
import path from 'node:path';

export class JsonStore {
  constructor(file = process.env.SAGE_DATA_FILE ?? './data/store.json') {
    this.file = path.resolve(file);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { mails: [], approvals: [], audit: [], settings: {}, summaries: [] };
  }
  save() { fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2)); }
  addAudit(event) { this.state.audit.push({ ...event, at: new Date().toISOString() }); this.save(); }
  upsertMail(mail) { const i = this.state.mails.findIndex((m) => m.id === mail.id); if (i >= 0) this.state.mails[i] = { ...this.state.mails[i], ...mail }; else this.state.mails.push(mail); this.save(); return mail; }
  getMail(id) { return this.state.mails.find((m) => m.id === id); }
  listMails() { return [...this.state.mails].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)); }
  addApproval(approval) { this.state.approvals.push(approval); this.save(); return approval; }
  getApproval(id) { return this.state.approvals.find((a) => a.id === id); }
  updateApproval(id, patch) { const approval = this.getApproval(id); if (!approval) return null; Object.assign(approval, patch); this.save(); return approval; }
  pendingApprovals() { return this.state.approvals.filter((a) => ['pending', 'waiting_for_agent'].includes(a.status)); }
}
