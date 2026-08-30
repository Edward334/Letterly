export class CloudMailClient {
  constructor({ baseUrl, token, accountId, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
    this.accountId = accountId;
    this.fetch = fetchImpl;
  }
  async request(path, options = {}) {
    const response = await this.fetch(`${this.baseUrl}${path}`, { signal: AbortSignal.timeout(options.timeoutMs ?? 30_000), ...options, headers: { authorization: this.token, 'content-type': 'application/json', ...(options.headers ?? {}) } });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw }; }
    if (!response.ok) { const error = new Error(data?.message ?? `Cloud-Mail ${response.status}`); error.status = response.status; throw error; }
    return data;
  }
  listInbox({ page = 1, size = 20, full = 1 } = {}) { return this.request('/api/public/emailList', { method: 'POST', body: JSON.stringify({ type: 0, num: page, size, full, timeSort: 'asc', toEmail: 'sage@astryn.top' }) }); }
  static rows(response) { const candidates = [response?.data, response?.list, response?.records, response?.rows, response?.data?.list, response?.data?.records]; return candidates.find(Array.isArray) ?? []; }
  sendReply({ emailId, receiveEmail, subject, content, text, attachments = [] }) { return this.request('/api/email/send', { method: 'POST', body: JSON.stringify({ accountId: this.accountId, receiveEmail, subject, content, text, sendType: 'reply', emailId, attachments }) }); }
}
