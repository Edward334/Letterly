import test from 'node:test';
import assert from 'node:assert/strict';
import { QQBotClient } from '../src/index.js';

test('caches QQ access token and sends C2C message', async () => {
  const calls = [];
  const client = new QQBotClient({ appId: 'app', appSecret: 'secret', fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (url.includes('getAppAccessToken')) return new Response(JSON.stringify({ access_token: 'access', expires_in: 7200 }), { status: 200 });
    return new Response(JSON.stringify({ id: 'message-id' }), { status: 200 });
  } });
  await client.sendC2C('openid', 'hello');
  await client.sendC2C('openid', 'again');
  assert.equal(calls.filter((call) => call.url.includes('getAppAccessToken')).length, 1);
  assert.match(calls[1].url, /api\.sgroup\.qq\.com\/v2\/users\/openid\/messages/);
  assert.equal(calls[1].options.headers.authorization, 'QQBot access');
  assert.equal(JSON.parse(calls[1].options.body).content, 'hello');
});
