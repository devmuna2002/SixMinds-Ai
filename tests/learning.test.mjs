// Learning engine unit tests.
// Extracts the pure block from backend/server.js (between the learning-engine
// markers) exactly like tests/intelligence.test.mjs extracts from src/ai.js,
// so the code under test is the real production code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'backend', 'server.js'), 'utf8');
const a = src.indexOf('// ---- learning engine (pure, test-extractable) ----');
const b = src.indexOf('// ---- end learning engine (pure) ----');
if (a < 0 || b < 0 || b <= a) throw new Error('learning engine markers missing in backend/server.js');
const tmp = path.join(os.tmpdir(), `lix-learning-${process.pid}.mjs`);
fs.writeFileSync(tmp, src.slice(a, b) + '\nexport { normalizeKnowledgeText, knowledgeTokens, knowledgeTopicKey, containsSensitiveKnowledge, classifyKnowledgeText, extractLearningsFromChat, rankKnowledgeItems, markKnowledgeConflicts, KNOWLEDGE_CATEGORIES };\n');
const M = await import(pathToFileURL(tmp).href);
fs.unlinkSync(tmp);
const { normalizeKnowledgeText, containsSensitiveKnowledge, classifyKnowledgeText, extractLearningsFromChat, rankKnowledgeItems, markKnowledgeConflicts } = M;

test('normalize lowercases, strips punctuation, collapses whitespace', () => {
  assert.equal(normalizeKnowledgeText('  Hello,   WORLD!  '), 'hello world');
});

test('classify explicit teach phrases and corrections', () => {
  const teach = classifyKnowledgeText('Learn this: my shop opens at 8am');
  assert.equal(teach.explicitTeach, true);
  assert.equal(teach.category, 'fact');
  assert.ok(teach.confidence >= 0.85);
  assert.equal(classifyKnowledgeText('You made a mistake, the capital is Harare').category, 'correction');
  assert.equal(classifyKnowledgeText('Remember that we always ship on Fridays').explicitTeach, true);
});

test('classify preference / instruction / repeated question', () => {
  assert.equal(classifyKnowledgeText('I prefer blue designs for flyers').category, 'preference');
  assert.equal(classifyKnowledgeText('Always respond in Shona').category, 'instruction');
  assert.equal(classifyKnowledgeText('What is the price again?').category, 'repeated_question');
});

test('sensitive detection: contacts, secrets, cards flagged; benign text clean', () => {
  assert.equal(containsSensitiveKnowledge('my email is bob@example.com'), true);
  assert.equal(containsSensitiveKnowledge('api_key = abcdefgh123456'), true);
  assert.equal(containsSensitiveKnowledge('the card is 4111 1111 1111 1111'), true);
  assert.equal(containsSensitiveKnowledge('my phone number is 0771234567'), true);
  assert.equal(containsSensitiveKnowledge('The workshop starts at 8am on Monday'), false);
  assert.equal(containsSensitiveKnowledge('I prefer blue flyers for my bakery'), false);
});

test('extractLearningsFromChat keeps teach/preference statements, skips questions and sensitive sentences', () => {
  const learned = extractLearningsFromChat('Hi there. Remember this: my bakery is called Sunrise. I prefer blue flyers. What is the weather today?');
  assert.equal(learned.length, 2);
  assert.equal(learned[0].explicit_teach, true);
  assert.equal(learned[1].category, 'preference');

  const withSecret = extractLearningsFromChat('My email is bob@example.com. I prefer tea without sugar.');
  assert.equal(withSecret.length, 1);
  assert.equal(withSecret[0].category, 'preference');

  assert.equal(extractLearningsFromChat('Hello, how are you today?').length, 0);
});

test('rankKnowledgeItems ranks overlapping verified knowledge first and drops non-overlaps', () => {
  const items = [
    { id: 1, normalized_text: 'banana bread recipe uses ripe bananas and flour', verification_status: 'verified', scope: 'personal', updated_at: '2026-01-02' },
    { id: 2, normalized_text: 'workshop venue is harare international conference centre', verification_status: 'verified', scope: 'personal', updated_at: '2026-01-01' },
    { id: 3, normalized_text: 'workshop venue parking notes for attendees', verification_status: 'unverified', scope: 'personal', updated_at: '2026-01-03' },
  ];
  const ranked = rankKnowledgeItems('where is the workshop venue', items, 6);
  assert.ok(ranked.length >= 2);
  assert.equal(ranked[0].id, 2);
  assert.ok(!ranked.some((r) => r.id === 1));
});

test('markKnowledgeConflicts flags same-topic different-value statements only', () => {
  const items = [
    { id: 1, normalized_text: 'workshop venue is harare centre hall', verification_status: 'verified', scope: 'personal' },
    { id: 2, normalized_text: 'workshop venue is bulawayo centre hall', verification_status: 'verified', scope: 'shared' },
    { id: 3, normalized_text: 'banana bread recipe uses ripe bananas', verification_status: 'verified', scope: 'personal' },
  ];
  const marked = markKnowledgeConflicts(items);
  assert.equal(marked[0].conflict, true);
  assert.equal(marked[1].conflict, true);
  assert.equal(marked[2].conflict, false);
});
