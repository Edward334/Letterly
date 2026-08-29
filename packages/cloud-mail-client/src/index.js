export class CloudMailClient {
  constructor({ baseUrl, token, accountId, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
    this.accountId = accountId;
    this.fetch = fetchImpl;
  }
  async request(path, options = {}) {
    const response = await this.fetch(`${this.baseUrl}${path}`, { ...options, headers: { authorization: this.token, 'content-type': 'application/json', ...(options.headers ?? {}) } });
    const data = await response.json();
    if (!response.ok) { const error = new Error(data?.message ?? `Cloud-Mail ${response.status}`); error.status = response.status; throw error; }
    return data;
  }
  listInbox({ page = 1, size = 20, full = 1 } = {}) { return this.request('/api/public/emailList', { method: 'POST', body: JSON.stringify({ type: 0, num: page, size, full, timeSort: 'asc', toEmail: 'sage@astryn.top' }) }); }
  sendReply({ emailId, receiveEmail, subject, content, text, attachments = [] }) { return this.request('/api/email/send', { method: 'POST', body: JSON.stringify({ accountId: this.accountId, receiveEmail, subject, content, text, sendType: 'reply', emailId, attachments }) }); }
}
