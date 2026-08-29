export class QQBotClient {
  constructor({ appId, appSecret, fetchImpl = fetch }) {
    this.appId = appId;
    this.appSecret = appSecret;
    this.fetch = fetchImpl;
    this.accessToken = null;
    this.expiresAt = 0;
  }
  async token() {
    if (this.accessToken && Date.now() < this.expiresAt - 60_000) return this.accessToken;
    const response = await this.fetch('https://api.bot.qq.com/app/getAppAccessToken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appId: this.appId, clientSecret: this.appSecret }) });
    const data = await response.json();
    if (!response.ok || !data.access_token) throw new Error(data?.message ?? `QQ token ${response.status}`);
    this.accessToken = data.access_token;
    this.expiresAt = Date.now() + Number(data.expires_in ?? 7200) * 1000;
    return this.accessToken;
  }
  async sendC2C(userOpenid, content, keyboard) {
    const token = await this.token();
    const response = await this.fetch(`https://api.bot.qq.com/v2/users/${encodeURIComponent(userOpenid)}/messages`, { method: 'POST', headers: { authorization: `QQBot ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ msg_type: 0, content, ...(keyboard ? { keyboard } : {}) }) });
    const data = await response.json();
    if (!response.ok) { const error = new Error(data?.message ?? `QQ message ${response.status}`); error.status = response.status; throw error; }
    return data;
  }
}
