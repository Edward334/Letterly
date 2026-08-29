import test from 'node:test';
import assert from 'node:assert/strict';
import { ProviderPool } from '../src/index.js';

test('falls back only on retryable provider failures', async () => {
  const pool = new ProviderPool([{ name: 'primary', model: 'a', baseUrl: 'https://a', priority: 1 }, { name: 'backup', model: 'b', baseUrl: 'https://b', priority: 2 }]);
  let calls = 0;
  const result = await pool.complete({ messages: [] }, async () => { calls += 1; if (calls === 1) { const error = new Error('timeout'); error.retryable = true; throw error; } return { text: 'ok' }; });
  assert.equal(result.provider, 'backup');
  assert.equal(result.fallbackCount, 1);
});

test('does not hide policy failures by switching providers', async () => {
  const pool = new ProviderPool([{ name: 'primary', model: 'a', baseUrl: 'https://a', priority: 1 }, { name: 'backup', model: 'b', baseUrl: 'https://b', priority: 2 }]);
  await assert.rejects(() => pool.complete({ messages: [] }, async () => { const error = new Error('content rejected'); error.retryable = false; throw error; }), /content rejected/);
  assert.equal(pool.events.length, 1);
});
