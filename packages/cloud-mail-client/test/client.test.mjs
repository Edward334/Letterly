import test from 'node:test';
import assert from 'node:assert/strict';
import { CloudMailClient } from '../src/index.js';

test('uses Cloud-Mail inbox and reply contracts', async () => {
  const calls = [];
  const client = new CloudMailClient({ baseUrl: 'https://mail.test', token: 'token', accountId: 7, fetchImpl: async (url, options) => { calls.push({ url, options }); return new Response(JSON.stringify({ data: [{ emailId: 12 }] }), { status: 200, headers: { 'content-type': 'application/json' } }); } });
  const inbox = await client.listInbox({ page: 2, size: 50, full: 1 });
  const reply = await client.sendReply({ emailId: 12, receiveEmail: ['a@example.com'], subject: 'Re: test', content: '<p>ok</p>', text: 'ok' });
  assert.equal(inbox.data[0].emailId, 12);
  assert.equal(reply.data[0].emailId, 12);
  assert.equal(calls[0].options.headers.authorization, 'token');
  assert.equal(JSON.parse(calls[0].options.body).num, 2);
  assert.equal(JSON.parse(calls[1].options.body).sendType, 'reply');
});

test('normalizes nested Cloud-Mail rows', () => assert.deepEqual(CloudMailClient.rows({ data: { records: [{ emailId: 1 }] } }), [{ emailId: 1 }]));
