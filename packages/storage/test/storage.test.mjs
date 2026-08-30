import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SqliteStore } from '../src/index.js';

function tempFile() { return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sage-storage-')), 'sage.sqlite'); }

test('persists mails, approvals, state and jobs across restart', () => {
  const file = tempFile();
  const first = new SqliteStore(file);
  first.setState('ingestStartedAt', '2026-08-30T00:00:00.000Z');
  first.upsertMail({ id: 'm-1', threadId: 't-1', from: 'a@example.com', to: 'sage@astryn.top', subject: 'Test', text: 'Hello', html: '', summary: 'Hello', receivedAt: '2026-08-30T01:00:00.000Z', risk: 'high', status: 'pending', statusLabel: '待确认', attachments: [] });
  first.addApproval({ id: 'SAGE-ABCDEF1234', mailId: 'm-1', threadId: 't-1', status: 'pending', risk: 'high', draft: 'Draft', createdAt: '2026-08-30T01:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z' });
  const jobId = first.enqueueJob('process_mail', { mailId: 'm-1' });
  first.addAudit({ type: 'test' });
  first.close();

  const second = new SqliteStore(file);
  assert.equal(second.state.ingestStartedAt, '2026-08-30T00:00:00.000Z');
  assert.equal(second.getMail('m-1').subject, 'Test');
  assert.equal(second.pendingApprovals()[0].id, 'SAGE-ABCDEF1234');
  assert.equal(second.dueJobs()[0].id, jobId);
  assert.equal(second.markEvent('evt-1'), true);
  assert.equal(second.markEvent('evt-1'), false);
  second.close();
});
