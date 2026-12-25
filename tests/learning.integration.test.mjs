// Learning engine integration test: boots the real backend on a temp SQLite
// DB (no provider keys needed — knowledge/feedback/eval endpoints only) and
// exercises teach -> retrieve -> correct -> shared-verify -> feedback -> eval
// session -> task approval, including per-user privacy isolation.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3217;
const BASE = `http://127.0.0.1:${PORT}`;
const runId = `${process.pid}-${Date.now()}`;
const adminEmail = `admin-${runId}@test.local`;
const bobEmail = `bob-${runId}@test.local`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lix-learn-'));
let child;
let adminToken;
let bobToken;

async function api(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Auth-Token': token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
async function register(email, name) {
  const r = await api('POST', '/api/auth/register', { body: { name, email, password: 'test-password-123' } });
  assert.ok(r.status === 200 || r.status === 201, `register ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

before(async () => {
  child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(root, 'backend'),
    env: {
      ...process.env,
      PORT: String(PORT), HOST: '127.0.0.1',
      DB_FILE: path.join(tmpDir, 'test.sqlite'),
      ADMIN_EMAILS: adminEmail,
      OPENAI_API_KEY: '', POLLINATIONS_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const deadline = Date.now() + 20000;
  for (;;) {
    try { const r = await fetch(BASE + '/health'); if (r.ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('backend did not start in time');
    await new Promise((r) => setTimeout(r, 300));
  }
  adminToken = await register(adminEmail, 'Admin User');
  bobToken = await register(bobEmail, 'Bob User');
});
after(() => {
  try { child?.kill('SIGTERM'); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('explicit teach stores verified personal knowledge; sensitive text rejected', async () => {
  const ok = await api('POST', '/api/knowledge', { token: adminToken, body: { text: 'Learn this: the Blubrands workshop venue is the Harare International Conference Centre' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.knowledge.verificationStatus, 'verified');
  assert.equal(ok.data.knowledge.scope, 'personal');

  const bad = await api('POST', '/api/knowledge', { token: bobToken, body: { text: 'my email is bob@example.com, remember it' } });
  assert.equal(bad.status, 400);
});

test('auto-learn stores explicit teach as verified and ignores plain questions', async () => {
  const learned = await api('POST', '/api/knowledge/learn', { token: bobToken, body: { text: 'Remember this: my bakery is called Sunrise.' } });
  assert.equal(learned.data.learned.length, 1);
  assert.equal(learned.data.learned[0].verificationStatus, 'verified');

  const none = await api('POST', '/api/knowledge/learn', { token: bobToken, body: { text: 'Hello, how are you today?' } });
  assert.equal(none.data.learned.length, 0);
});

test('correction supersedes the old item and retrieval returns the correction', async () => {
  const list = await api('GET', '/api/knowledge?scope=personal', { token: adminToken });
  const venue = list.data.knowledge.find((k) => /workshop venue/i.test(k.originalText));
  assert.ok(venue, 'venue item exists');

  const corrected = await api('POST', `/api/knowledge/${venue.id}/correct`, {
    token: adminToken,
    body: { correction: 'You made a mistake: the workshop venue is the Celebration Centre in Borrowdale' },
  });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
  assert.equal(corrected.data.knowledge.category, 'correction');
  assert.equal(corrected.data.knowledge.version, 2);

  const rel = await api('GET', `/api/knowledge/relevant?q=${encodeURIComponent('workshop venue')}`, { token: adminToken });
  assert.ok(rel.data.items.some((i) => /Celebration Centre/.test(i.originalText)), 'correction is retrieved');
  assert.ok(!rel.data.items.some((i) => i.id === venue.id), 'superseded item is not retrieved');
});

test('shared knowledge stays private until an admin verifies it', async () => {
  const created = await api('POST', '/api/knowledge', { token: bobToken, body: { text: 'The national museum opens on weekdays at 9am', scope: 'shared' } });
  assert.equal(created.data.knowledge.verificationStatus, 'pending_review');
  const sharedId = created.data.knowledge.id;

  const beforeVerify = await api('GET', `/api/knowledge/relevant?q=${encodeURIComponent('museum opens weekdays')}`, { token: bobToken });
  assert.ok(!beforeVerify.data.items.some((i) => i.id === sharedId), 'pending shared item not retrievable');

  const asBob = await api('POST', `/api/knowledge/${sharedId}/verify`, { token: bobToken, body: { status: 'verified' } });
  assert.equal(asBob.status, 403, 'non-admin cannot verify');

  const verified = await api('POST', `/api/knowledge/${sharedId}/verify`, { token: adminToken, body: { status: 'verified' } });
  assert.equal(verified.data.knowledge.verificationStatus, 'verified');

  const afterVerify = await api('GET', `/api/knowledge/relevant?q=${encodeURIComponent('museum opens weekdays')}`, { token: bobToken });
  assert.ok(afterVerify.data.items.some((i) => i.id === sharedId), 'verified shared item retrievable');
});

test('feedback teach creates personal knowledge; eval session proposes deduped tasks', async () => {
  const fb = await api('POST', '/api/feedback', { token: bobToken, body: { kind: 'teach', rating: 0, teachText: 'I prefer invoices as PDF documents', conversationId: 'c1', messageId: 'm1' } });
  assert.equal(fb.status, 200, JSON.stringify(fb.data));
  assert.ok(fb.data.knowledge, 'teach feedback created knowledge');
  assert.equal(fb.data.knowledge.category, 'preference');

  for (let i = 0; i < 2; i++) {
    const neg = await api('POST', '/api/feedback', { token: bobToken, body: { kind: 'rating', rating: -1, explanation: 'ignored my instructions' } });
    assert.equal(neg.status, 200);
  }

  const report = await api('GET', '/api/eval/report', { token: adminToken });
  assert.equal(report.status, 200, JSON.stringify(report.data));
  assert.ok(report.data.counts.feedbackNegative >= 2);
  assert.ok(report.data.weaknesses.some((w) => w.key === 'negative_ratings'));

  const denied = await api('GET', '/api/eval/report', { token: bobToken });
  assert.equal(denied.status, 403);

  const session1 = await api('POST', '/api/eval/session', { token: adminToken, body: {} });
  assert.equal(session1.status, 200, JSON.stringify(session1.data));
  const task = session1.data.created.find((t) => t.weaknessKey === 'negative_ratings');
  assert.ok(task, 'session proposed a negative_ratings task');

  const session2 = await api('POST', '/api/eval/session', { token: adminToken, body: {} });
  assert.ok(session2.data.existing.includes('negative_ratings'), 'second session dedupes open task');
  assert.ok(!session2.data.created.some((t) => t.weaknessKey === 'negative_ratings'));

  const approved = await api('POST', `/api/eval/tasks/${task.id}/status`, { token: adminToken, body: { status: 'approved' } });
  assert.equal(approved.data.status, 'approved');
});
