import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMail, Risk, makeApprovalId, defaultSummary, isSchedulingRequest } from '../src/index.js';

test('classifies ordinary mail as low risk', () => assert.equal(classifyMail({ subject: '收到', text: '谢谢，资料收到了', html: '', attachments: [] }), Risk.LOW));
test('classifies scheduling as high risk', () => assert.equal(classifyMail({ subject: '时间确认', text: '请确认周三是否方便', html: '', attachments: [] }), Risk.HIGH));
test('recognizes scheduling requests for provisional replies', () => assert.equal(isSchedulingRequest({ subject: '活动安排', text: '请告诉我哪天方便参加', html: '' }), true));
test('blocks reading attachments over 10MB', () => assert.equal(classifyMail({ subject: '文件', text: '请查收', html: '', attachments: [{ size: 10 * 1024 * 1024 + 1 }] }), Risk.LARGE_ATTACHMENT));
test('approval ids have stable safe format', () => assert.match(makeApprovalId(), /^SAGE-[A-F0-9]{10}$/));
test('summary has a zero-mail format', () => assert.match(defaultSummary({ date: '2026-08-30', mails: [] }), /今日收到：0 封[\s\S]*今日没有收到邮件/));
