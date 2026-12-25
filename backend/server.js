/* RETIRED — DO NOT RUN. The canonical backend is now /server.js at the
   repo root: website + CODEXIS desktop + this mobile app share ONE
   database (data/db.json), ONE plan catalog and ONE Paynow method set
   (EcoCash / OneMoney / InnBucks / Card / Zimswitch). This Express +
   SQLite server has a separate database and would split accounts and
   payments again. Kept for reference only. Migration of its data was
   done by tools/migrate-lix-to-canonical.js. */
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType, PageNumber, TableOfContents, BorderStyle, Header, Footer, PageOrientation } from 'docx';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import multer from 'multer';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config({ path: path.join(__dirname, '..', '.env'), override: false });
const app = express();
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const POLLINATIONS_BASE = 'https://gen.pollinations.ai';
const cleanKey = (v) => {
  const s = String(v || '').trim();
  if (!s || /replace_with|your[-_]|placeholder/i.test(s)) return '';
  return s;
};
const POLLINATIONS_KEY = cleanKey(process.env.POLLINATIONS_API_KEY);
const OPENAI_BASE = String(process.env.OPENAI_BASE_URL || 'https://api.openai.com').trim();
const OPENAI_KEY = cleanKey(process.env.OPENAI_API_KEY);
const LUNA_MODEL = process.env.LUNA_MODEL || 'gpt-6-luna';
const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const PRIMARY_AI_PROVIDER = (process.env.PRIMARY_AI_PROVIDER || (OPENAI_KEY ? 'openai' : 'pollinations')).toLowerCase();
const GLOBAL_BUDGET_USD = Number(process.env.AI_GLOBAL_BUDGET_USD || 5.0);
let runtimeKillSwitch = String(process.env.AI_KILL_SWITCH || 'false').toLowerCase() === 'true';
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || '';
const ADMIN_EMAILS = new Set(String(process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

// GPT-6 Luna published standard rates (USD per 1M tokens)
const TOKEN_PRICING_PER_M = {
  input: Number(process.env.LUNA_INPUT_PRICE_PER_M || 0.10),
  cachedInput: Number(process.env.LUNA_CACHED_INPUT_PRICE_PER_M || 0.01),
  output: Number(process.env.LUNA_OUTPUT_PRICE_PER_M || 0.50),
};
const BUDGET_ALERT_THRESHOLDS = [50, 75, 90, 100];
const DB_FILE = path.resolve(process.env.DB_FILE || path.join(__dirname, 'data', 'lix.sqlite'));
const DB_DIR = path.dirname(DB_FILE);
fs.mkdirSync(DB_DIR, { recursive: true });

if (!OPENAI_KEY && !POLLINATIONS_KEY) {
  console.warn(`[SixMinds] Neither OPENAI_API_KEY nor POLLINATIONS_API_KEY is configured. Add one to ${path.join(__dirname, '.env')} and restart. AI endpoints will return 503.`);
} else if (!OPENAI_KEY) {
  console.warn('[SixMinds] OPENAI_API_KEY is not set; text requests will fall back to Pollinations until GPT-6 Luna is configured.');
}

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'starter',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('chat','image','video')),
  count INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, day, kind)
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_usage_user_day ON usage(user_id, day);
CREATE TABLE IF NOT EXISTS user_connectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  display_name TEXT NOT NULL,
  encrypted_tokens TEXT,
  server_url TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, provider)
);
CREATE TABLE IF NOT EXISTS connector_oauth_states (
  state TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  code_verifier TEXT,
  expires_at TEXT NOT NULL
);
`);

try { db.exec('ALTER TABLE connector_oauth_states ADD COLUMN code_verifier TEXT'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN avatar_data TEXT'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN plan_expires_at TEXT'); } catch {}
try { db.exec('ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0'); } catch {}

db.exec(`
CREATE TABLE IF NOT EXISTS paynow_orders (
  reference TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  method TEXT NOT NULL,
  phone TEXT,
  email TEXT NOT NULL,
  poll_url TEXT,
  redirect_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_paynow_user ON paynow_orders(user_id);
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS notebooks (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notebooks_user ON notebooks(user_id);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New session',
  messages_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  schedule_label TEXT NOT NULL DEFAULT 'Daily · 09:00',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_scheduled_user ON scheduled_tasks(user_id);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme_pref TEXT NOT NULL DEFAULT 'Midnight Blue',
  notifications_enabled INTEGER NOT NULL DEFAULT 1,
  custom_persona TEXT NOT NULL DEFAULT '',
  avatar_color TEXT NOT NULL DEFAULT '#1f3b8f',
  avatar_uri TEXT,
  default_task_mode TEXT NOT NULL DEFAULT 'ideas',
  auto_speak_replies INTEGER NOT NULL DEFAULT 0,
  speech_rate REAL NOT NULL DEFAULT 1.0,
  media_aspect TEXT NOT NULL DEFAULT 'Square (1:1)',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS library_items (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('doc','style','media')),
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_library_user ON library_items(user_id);
CREATE TABLE IF NOT EXISTS token_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  user_id INTEGER,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  feature TEXT NOT NULL DEFAULT 'chat',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ledger_user_date ON token_ledger(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_created ON token_ledger(created_at);
CREATE TABLE IF NOT EXISTS budget_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  threshold_pct INTEGER NOT NULL,
  spent_usd REAL NOT NULL,
  budget_usd REAL NOT NULL,
  month_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(month_key, threshold_pct)
);
`);
try { db.exec('ALTER TABLE paynow_orders ADD COLUMN applied INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE paynow_orders ADD COLUMN last_polled_at INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE paynow_orders ADD COLUMN paynow_reference TEXT'); } catch {}
// One-time: 'starter' used to be the column default, so every sign-up was silently on a paid tier. Nobody could
// have paid for Starter (no payment path existed), so move those accounts onto Free.
if (!db.prepare("SELECT 1 FROM app_meta WHERE key='free_default_migrated'").get()) {
  db.prepare("UPDATE users SET plan='free' WHERE plan='starter'").run();
  db.prepare("INSERT INTO app_meta(key,value) VALUES('free_default_migrated','1')").run();
}

// Autonomous intelligence increment 1: structured knowledge, feedback and
// improvement tasks. Personal rows are owner-only; shared rows are only
// readable by others once an admin verifies them (verification_status).
db.exec(`
CREATE TABLE IF NOT EXISTS knowledge_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'personal' CHECK(scope IN ('personal','shared','system')),
  category TEXT NOT NULL,
  original_text TEXT NOT NULL,
  normalized_text TEXT NOT NULL,
  topic_key TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'conversation',
  source_ref TEXT,
  confidence REAL NOT NULL DEFAULT 0.5,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK(verification_status IN ('unverified','verified','pending_review','rejected','superseded')),
  version INTEGER NOT NULL DEFAULT 1,
  supersedes_id INTEGER REFERENCES knowledge_items(id) ON DELETE SET NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, scope, normalized_text)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_user ON knowledge_items(user_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_knowledge_scope_status ON knowledge_items(scope, verification_status);
CREATE TABLE IF NOT EXISTS feedback_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT,
  message_id TEXT,
  rating INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'rating' CHECK(kind IN ('rating','correct','teach','confirm','report_problem')),
  explanation TEXT,
  knowledge_id INTEGER REFERENCES knowledge_items(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_kind ON feedback_events(kind, created_at DESC);
CREATE TABLE IF NOT EXISTS improvement_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  weakness_key TEXT NOT NULL,
  title TEXT NOT NULL,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','rejected','done')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON improvement_tasks(status, created_at DESC);
`);


const PLAN_LIMITS = {
  free: {
    chat: Number(process.env.FREE_CHAT_LIMIT || 20),
    image: Number(process.env.FREE_IMAGE_LIMIT || 3),
    video: Number(process.env.FREE_VIDEO_LIMIT || 0),
    monthlyInputTokens: Number(process.env.FREE_MONTHLY_INPUT_TOKENS || 300_000),
    monthlyOutputTokens: Number(process.env.FREE_MONTHLY_OUTPUT_TOKENS || 60_000),
    maxOutputTokensPerRequest: Number(process.env.FREE_MAX_OUTPUT_TOKENS || 1_024),
  },
  starter: {
    chat: Number(process.env.STARTER_CHAT_LIMIT || 60),
    image: Number(process.env.STARTER_IMAGE_LIMIT || 10),
    video: Number(process.env.STARTER_VIDEO_LIMIT || 1),
    monthlyInputTokens: Number(process.env.STARTER_MONTHLY_INPUT_TOKENS || 2_000_000),
    monthlyOutputTokens: Number(process.env.STARTER_MONTHLY_OUTPUT_TOKENS || 500_000),
    maxOutputTokensPerRequest: Number(process.env.STARTER_MAX_OUTPUT_TOKENS || 2_048),
  },
  pro: {
    chat: Number(process.env.PRO_CHAT_LIMIT || 250),
    image: Number(process.env.PRO_IMAGE_LIMIT || 50),
    video: Number(process.env.PRO_VIDEO_LIMIT || 10),
    monthlyInputTokens: Number(process.env.PRO_MONTHLY_INPUT_TOKENS || 8_000_000),
    monthlyOutputTokens: Number(process.env.PRO_MONTHLY_OUTPUT_TOKENS || 2_000_000),
    maxOutputTokensPerRequest: Number(process.env.PRO_MAX_OUTPUT_TOKENS || 4_096),
  },
  premium: {
    chat: Number(process.env.PREMIUM_CHAT_LIMIT || 600),
    image: Number(process.env.PREMIUM_IMAGE_LIMIT || 150),
    video: Number(process.env.PREMIUM_VIDEO_LIMIT || 40),
    monthlyInputTokens: Number(process.env.PREMIUM_MONTHLY_INPUT_TOKENS || 20_000_000),
    monthlyOutputTokens: Number(process.env.PREMIUM_MONTHLY_OUTPUT_TOKENS || 5_000_000),
    maxOutputTokensPerRequest: Number(process.env.PREMIUM_MAX_OUTPUT_TOKENS || 8_192),
  },
  // Legacy aliases so existing SQLite rows keep working cleanly
  creator: {
    chat: Number(process.env.CREATOR_CHAT_LIMIT || 250),
    image: Number(process.env.CREATOR_IMAGE_LIMIT || 50),
    video: Number(process.env.CREATOR_VIDEO_LIMIT || 10),
    monthlyInputTokens: Number(process.env.PRO_MONTHLY_INPUT_TOKENS || 8_000_000),
    monthlyOutputTokens: Number(process.env.PRO_MONTHLY_OUTPUT_TOKENS || 2_000_000),
    maxOutputTokensPerRequest: Number(process.env.PRO_MAX_OUTPUT_TOKENS || 4_096),
  },
  studio: {
    chat: Number(process.env.STUDIO_CHAT_LIMIT || 600),
    image: Number(process.env.STUDIO_IMAGE_LIMIT || 150),
    video: Number(process.env.STUDIO_VIDEO_LIMIT || 40),
    monthlyInputTokens: Number(process.env.PREMIUM_MONTHLY_INPUT_TOKENS || 20_000_000),
    monthlyOutputTokens: Number(process.env.PREMIUM_MONTHLY_OUTPUT_TOKENS || 5_000_000),
    maxOutputTokensPerRequest: Number(process.env.PREMIUM_MAX_OUTPUT_TOKENS || 8_192),
  },
};
const PLAN_LABELS = { free: 'Free', starter: 'Starter', pro: 'Pro', premium: 'Premium', creator: 'Pro', studio: 'Premium' };
// A paid plan lapses back to Free once plan_expires_at passes (no expiry = granted manually, never lapses).
function effectivePlan(user) {
  const plan = PLAN_LIMITS[user.plan] ? user.plan : 'free';
  if (plan !== 'free' && user.plan_expires_at && Date.parse(user.plan_expires_at) <= Date.now()) return 'free';
  return plan;
}
const PLAN_CATALOG = [
  {
    id: 'free',
    name: 'Free',
    priceUsd: 0,
    annualPriceUsd: 0,
    period: 'forever',
    badge: 'Free',
    features: ['10 standard messages / day', 'Basic Bluebrands AI access', '300K in / 60K out tokens per month', 'Limited file analysis'],
  },
  {
    id: 'starter',
    name: 'Starter',
    priceUsd: 4.99,
    annualPriceUsd: 49.90,
    period: 'month',
    badge: 'Entry',
    features: ['2M input / 500K output tokens per month', 'Coding and debugging', 'File and document analysis', 'Usage dashboard'],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceUsd: 9.99,
    annualPriceUsd: 99.90,
    period: 'month',
    badge: 'Recommended',
    features: ['8M input / 2M output tokens per month', 'Advanced coding workflows', 'Larger file-analysis allowance', 'Connected integrations'],
  },
  {
    id: 'premium',
    name: 'Premium',
    priceUsd: 19.99,
    annualPriceUsd: 199.90,
    period: 'month',
    badge: 'Power Users',
    features: ['20M input / 5M output tokens per month', 'Advanced project workflows', 'Expanded creative credits', 'Priority support'],
  },
];
const currentMonthKey = () => new Date().toISOString().slice(0, 7);
const calculateTokenCostUsd = ({ inputTokens = 0, cachedInputTokens = 0, outputTokens = 0 }) => {
  const billableInput = Math.max(0, Number(inputTokens) - Number(cachedInputTokens));
  const cached = Math.max(0, Number(cachedInputTokens));
  const output = Math.max(0, Number(outputTokens));
  const cost =
    (billableInput / 1_000_000) * TOKEN_PRICING_PER_M.input +
    (cached / 1_000_000) * TOKEN_PRICING_PER_M.cachedInput +
    (output / 1_000_000) * TOKEN_PRICING_PER_M.output;
  return Number(cost.toFixed(6));
};
function getMonthlySpendUsd(monthKey = currentMonthKey()) {
  const row = db.prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS total FROM token_ledger WHERE substr(created_at, 1, 7) = ?`).get(monthKey);
  return Number((row?.total || 0).toFixed(6));
}
function getUserMonthlyTokens(userId, monthKey = currentMonthKey()) {
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(input_tokens), 0) AS inputTokens,
      COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
      COALESCE(SUM(output_tokens), 0) AS outputTokens,
      COALESCE(SUM(cost_usd), 0) AS costUsd
    FROM token_ledger
    WHERE user_id = ? AND substr(created_at, 1, 7) = ?
  `).get(userId, monthKey);
  return {
    inputTokens: Number(row?.inputTokens || 0),
    cachedInputTokens: Number(row?.cachedInputTokens || 0),
    outputTokens: Number(row?.outputTokens || 0),
    costUsd: Number((row?.costUsd || 0).toFixed(6)),
  };
}
function checkAndRecordBudgetAlerts(monthKey = currentMonthKey()) {
  if (GLOBAL_BUDGET_USD <= 0) return [];
  const spent = getMonthlySpendUsd(monthKey);
  const pct = (spent / GLOBAL_BUDGET_USD) * 100;
  const triggered = [];
  for (const threshold of BUDGET_ALERT_THRESHOLDS) {
    if (pct >= threshold) {
      const info = db.prepare(`INSERT OR IGNORE INTO budget_alerts(threshold_pct, spent_usd, budget_usd, month_key) VALUES(?,?,?,?)`)
        .run(threshold, spent, GLOBAL_BUDGET_USD, monthKey);
      if (info.changes > 0) {
        console.warn(`[SixMinds Budget Alert] Reached ${threshold}% of $${GLOBAL_BUDGET_USD.toFixed(2)} monthly budget ($${spent.toFixed(4)} spent).`);
        triggered.push(threshold);
      }
    }
  }
  return triggered;
}
function recordTokenUsage({ requestId, userId, provider, model, feature = 'chat', inputTokens = 0, cachedInputTokens = 0, outputTokens = 0, status = 'ok' }) {
  const costUsd = calculateTokenCostUsd({ inputTokens, cachedInputTokens, outputTokens });
  db.prepare(`
    INSERT INTO token_ledger(request_id, user_id, provider, model, feature, input_tokens, cached_input_tokens, output_tokens, cost_usd, status)
    VALUES(?,?,?,?,?,?,?,?,?,?)
  `).run(requestId || randomUUID(), userId || null, provider, model, feature, inputTokens, cachedInputTokens, outputTokens, costUsd, status);
  checkAndRecordBudgetAlerts();
  return costUsd;
}
function requireAdmin(req, res, next) {
  const keyHeader = req.get('X-Admin-Key') || '';
  if (ADMIN_API_KEY && keyHeader && keyHeader === ADMIN_API_KEY) return next();
  return auth(req, res, () => {
    const email = String(req.user?.email || '').toLowerCase();
    if (ADMIN_EMAILS.size > 0 && ADMIN_EMAILS.has(email)) return next();
    return res.status(403).json({ error: 'Administrator access required.' });
  });
}
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);
const safeUser = (u) => ({ id: u.id, name: u.name, email: u.email, plan: effectivePlan(u), planExpiresAt: effectivePlan(u) === 'free' ? null : (u.plan_expires_at || null), avatarData: u.avatar_data || null, createdAt: u.created_at, isAdmin: ADMIN_EMAILS.has(String(u.email || '').toLowerCase()) });

app.disable('x-powered-by');
app.use((req, res, next) => {
  const reqId = req.get('X-Request-Id') || randomUUID();
  req.requestId = reqId;
  res.set('X-Request-Id', reqId);
  next();
});
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(s => s.trim()) : true, exposedHeaders: ['X-Usage-Limit','X-Auth-Required','Retry-After','X-Request-Id'] }));
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '25mb' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));
app.use('/api/ai', rateLimit({ windowMs: 60 * 1000, limit: Number(process.env.AI_RATE_LIMIT_PER_MINUTE || 30), standardHeaders: true, legacyHeaders: false }));

function auth(req, res, next) {
  const raw = req.get('X-Auth-Token');
  if (!raw) return res.status(401).set('X-Auth-Required','1').json({ error: 'Sign in is required.' });
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at > ?`).get(hashToken(raw), new Date().toISOString());
  if (!row) return res.status(401).set('X-Auth-Required','1').json({ error: 'Session expired. Please sign in again.' });
  req.user = row;
  next();
}
function usageCounts(userId) {
  const rows = db.prepare('SELECT kind, count FROM usage WHERE user_id=? AND day=?').all(userId, today());
  return Object.fromEntries(['chat','image','video'].map(k => [k, rows.find(r => r.kind === k)?.count || 0]));
}
function usagePayload(user) {
  const plan = effectivePlan(user);
  const used = usageCounts(user.id);
  const limits = PLAN_LIMITS[plan];
  const pct = (u, l) => (l > 0 ? Math.min(100, Math.round((u / l) * 100)) : 100);
  const percent = {
    chat: pct(used.chat, limits.chat),
    image: pct(used.image, limits.image),
    video: pct(used.video, limits.video),
  };
  const remainingPercent = {
    chat: Math.max(0, 100 - percent.chat),
    image: Math.max(0, 100 - percent.image),
    video: Math.max(0, 100 - percent.video),
  };
  const monthlyTokens = getUserMonthlyTokens(user.id);
  const monthlyLimits = {
    inputTokens: limits.monthlyInputTokens,
    outputTokens: limits.monthlyOutputTokens,
    maxOutputTokensPerRequest: limits.maxOutputTokensPerRequest,
  };
  return { plan, planLabel: PLAN_LABELS[plan], planExpiresAt: plan === 'free' ? null : (user.plan_expires_at || null), used, limits, percent, remainingPercent, monthlyTokens, monthlyLimits };
}
function reserveUsage(user, kind) {
  const plan = effectivePlan(user);
  const limit = PLAN_LIMITS[plan][kind];
  const current = usageCounts(user.id)[kind] || 0;
  if (current >= limit) return { ok: false, limit, planLabel: PLAN_LABELS[plan] };
  db.prepare(`INSERT INTO usage(user_id,day,kind,count) VALUES(?,?,?,1)
    ON CONFLICT(user_id,day,kind) DO UPDATE SET count=count+1`).run(user.id, today(), kind);
  return { ok: true };
}
function requireConfiguredKey(res, { isImage = false } = {}) {
  if (OPENAI_KEY || POLLINATIONS_KEY) return true;
  res.status(503).json({ error: isImage
    ? 'Image generation is not configured yet. Add OPENAI_API_KEY (or POLLINATIONS_API_KEY) to backend/.env and restart the server.'
    : 'AI provider is not configured. Add OPENAI_API_KEY to backend/.env and restart the server.' });
  return false;
}
function checkSpendingGuards(user, res) {
  if (runtimeKillSwitch) {
    res.status(503).json({ error: 'AI requests are temporarily paused by administrator spending controls.' });
    return false;
  }
  const spent = getMonthlySpendUsd();
  if (GLOBAL_BUDGET_USD > 0 && spent >= GLOBAL_BUDGET_USD) {
    checkAndRecordBudgetAlerts();
    res.status(503).json({ error: 'Platform monthly AI budget limit reached. Please contact support.' });
    return false;
  }
  const plan = effectivePlan(user);
  const limits = PLAN_LIMITS[plan];
  const monthly = getUserMonthlyTokens(user.id);
  if (monthly.inputTokens >= limits.monthlyInputTokens || monthly.outputTokens >= limits.monthlyOutputTokens) {
    res.status(429).set('X-Usage-Limit', '1').json({
      error: 'Monthly token allowance reached. Upgrade your plan or purchase additional credits.',
      planLabel: PLAN_LABELS[plan],
      monthlyTokens: monthly,
      monthlyLimits: { inputTokens: limits.monthlyInputTokens, outputTokens: limits.monthlyOutputTokens },
    });
    return false;
  }
  return true;
}
function safeUpstreamPath(raw) {
  let p = String(raw || '');
  if (!p.startsWith('/')) p = '/' + p;
  if (/^\/v1\/chat\/completions(?:\?|$)/.test(p)) return p;
  if (/^\/v1\/images\/edits(?:\?|$)/.test(p)) return p;
  if (/^\/v1\/models(?:\?|$)/.test(p)) return p;
  if (/^\/image\//.test(p)) return p;
  if (/^\/openai(?:\?|$)/.test(p)) return p;
  throw Object.assign(new Error('Unsupported AI endpoint.'), { status: 400 });
}
function providerHeaders(req, apiKey) {
  const headers = { Authorization: `Bearer ${apiKey}` };
  const contentType = req.get('content-type');
  if (contentType) headers['Content-Type'] = contentType;
  const accept = req.get('accept');
  if (accept) headers.Accept = accept;
  return headers;
}
function parseUsageFromPayload(rawText) {
  try {
    const data = JSON.parse(rawText);
    const u = data?.usage;
    if (!u) return null;
    return {
      inputTokens: Number(u.prompt_tokens || u.input_tokens || 0),
      cachedInputTokens: Number(u.prompt_tokens_details?.cached_tokens || u.input_tokens_details?.cached_tokens || 0),
      outputTokens: Number(u.completion_tokens || u.output_tokens || 0),
    };
  } catch { return null; }
}
function estimateTokensFromText(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}
async function proxyAI(req, res, { target = 'gen', path: requestedPath } = {}) {
  let upstreamPath;
  try { upstreamPath = safeUpstreamPath(requestedPath); }
  catch (e) { return res.status(e.status || 400).json({ error: e.message, requestId: req.requestId }); }
  const isImage = (req.method === 'GET' && upstreamPath.startsWith('/image/')) || upstreamPath.startsWith('/v1/images/');
  if (!requireConfiguredKey(res, { isImage })) return;
  if (!checkSpendingGuards(req.user, res)) return;

  if (isImage && req.method === 'GET' && upstreamPath.startsWith('/image/') && OPENAI_KEY) {
    const quota = reserveUsage(req.user, 'image');
    if (!quota.ok) {
      return res.status(429).set('X-Usage-Limit', '1').json({ error: 'Daily image limit reached.', limit: quota.limit, planLabel: quota.planLabel, requestId: req.requestId });
    }
    const rawPromptPart = upstreamPath.slice('/image/'.length).split('?')[0];
    const prompt = decodeURIComponent(rawPromptPart || '').trim();
    const qs = new URL(upstreamPath, 'http://localhost').searchParams;
    const fmt = qs.get('format') === 'png' ? 'png' : 'jpeg';
    const w = Number(qs.get('width') || 1024);
    const h = Number(qs.get('height') || 1024);
    const size = h > w ? '1024x1536' : w > h ? '1536x1024' : '1024x1024';
    const refund = () => db.prepare('UPDATE usage SET count=MAX(0,count-1) WHERE user_id=? AND day=? AND kind=?').run(req.user.id, today(), 'image');

    const tryOpenAIImage = async (payload) => fetch(new URL('/v1/images/generations', OPENAI_BASE), {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90000),
    });

    try {
      let imgRes = await tryOpenAIImage({ model: OPENAI_IMAGE_MODEL, prompt, size, output_format: fmt });
      if (!imgRes.ok && imgRes.status === 400) {
        const firstErr = await imgRes.text().catch(() => '');
        console.warn('[SixMinds image] retrying without output_format:', firstErr.slice(0, 300));
        // Older configured models (e.g. retired gpt-image-1) 400 with "model
        // does not exist" — fall back to gpt-image-2, which this key can use.
        const retryModel = OPENAI_IMAGE_MODEL === 'gpt-image-2' ? OPENAI_IMAGE_MODEL : 'gpt-image-2';
        imgRes = await tryOpenAIImage({ model: retryModel, prompt, size: '1024x1024' });
      }
      if (!imgRes.ok) {
        const errTxt = await imgRes.text().catch(() => '');
        console.error(`[SixMinds image] OpenAI ${imgRes.status} (${OPENAI_IMAGE_MODEL}):`, errTxt.slice(0, 400));
        if (!POLLINATIONS_KEY) {
          refund();
          let msg = 'Image generation failed.';
          try { const j = JSON.parse(errTxt); msg = j?.error?.message || j?.error || msg; } catch {}
          return res.status(imgRes.status).json({ error: msg, requestId: req.requestId });
        }
        // Refund before falling through to Pollinations fallback below
        refund();
      } else {
        const data = await imgRes.json();
        const item = data?.data?.[0] || {};
        if (item.b64_json) {
          const buf = Buffer.from(item.b64_json, 'base64');
          res.set('Content-Type', fmt === 'png' ? 'image/png' : 'image/jpeg');
          return res.send(buf);
        }
        if (item.url) {
          const dl = await fetch(item.url, { signal: AbortSignal.timeout(30000) });
          if (dl.ok) {
            const buf = Buffer.from(await dl.arrayBuffer());
            res.set('Content-Type', dl.headers.get('content-type') || (fmt === 'png' ? 'image/png' : 'image/jpeg'));
            return res.send(buf);
          }
        }
        console.error('[SixMinds image] OpenAI returned no b64_json or url');
        if (!POLLINATIONS_KEY) {
          refund();
          return res.status(502).json({ error: 'No image data returned.', requestId: req.requestId });
        }
        refund();
      }
    } catch (e) {
      console.error('[SixMinds image] OpenAI error:', e.message);
      refund();
      if (!POLLINATIONS_KEY) {
        return res.status(502).json({ error: `Image generation failed: ${e.message}`, requestId: req.requestId });
      }
    }
  }
  const useOpenAI = !isImage && (PRIMARY_AI_PROVIDER === 'openai' || !!OPENAI_KEY) && !!OPENAI_KEY;
  const apiKey = useOpenAI ? OPENAI_KEY : POLLINATIONS_KEY;
  const baseUrl = useOpenAI ? OPENAI_BASE : POLLINATIONS_BASE;
  const providerName = useOpenAI ? 'openai' : 'pollinations';

  if (target === 'text' || upstreamPath.startsWith('/openai')) {
    upstreamPath = '/v1/chat/completions';
  }
  const kind = isImage ? 'image' : 'chat';
  const quota = reserveUsage(req.user, kind);
  if (!quota.ok) {
    return res.status(429).set('X-Usage-Limit', '1').json({
      error: `Daily ${kind} limit reached.`,
      limit: quota.limit,
      planLabel: quota.planLabel,
      requestId: req.requestId,
    });
  }

  const plan = effectivePlan(req.user);
  const maxOutCap = PLAN_LIMITS[plan].maxOutputTokensPerRequest || 1024;
  let requestBody = req.body ? { ...req.body } : {};
  let activeModel = useOpenAI ? LUNA_MODEL : String(requestBody.model || LUNA_MODEL);

  if (!isImage && req.method === 'POST') {
    // Enforce server-side model ID & output-token ceiling (never trust client overrides)
    if (useOpenAI) {
      requestBody.model = LUNA_MODEL;
      activeModel = LUNA_MODEL;
      const requestedMax = Number(requestBody.max_completion_tokens || requestBody.max_tokens || maxOutCap);
      requestBody.max_completion_tokens = Math.min(Math.max(1, requestedMax), maxOutCap);
      delete requestBody.max_tokens;
      if (requestBody.stream && !requestBody.stream_options) {
        requestBody.stream_options = { include_usage: true };
      }
    } else {
      if (!requestBody.model || requestBody.model === 'openai-fast') requestBody.model = LUNA_MODEL;
      const requestedMax = Number(requestBody.max_tokens || maxOutCap);
      requestBody.max_tokens = Math.min(Math.max(1, requestedMax), maxOutCap);
      activeModel = String(requestBody.model || LUNA_MODEL);
    }
  }

  const approxInputTokens = !isImage ? estimateTokensFromText(JSON.stringify(requestBody.messages || '')) : 0;
  const url = new URL(upstreamPath, baseUrl);
  const controller = new AbortController();
  const timeoutMs = isImage ? Number(process.env.IMAGE_TIMEOUT_MS || 90000) : Number(process.env.CHAT_TIMEOUT_MS || 90000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  req.on('aborted', () => controller.abort());

  try {
    const init = { method: req.method, headers: providerHeaders(req, apiKey), signal: controller.signal };
    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = JSON.stringify(requestBody);
    const upstream = await fetchWithRetry(url, init, { retries: isImage ? 1 : 2, baseDelayMs: 600 });
    if (!upstream.ok) {
      db.prepare('UPDATE usage SET count=MAX(0,count-1) WHERE user_id=? AND day=? AND kind=?').run(req.user.id, today(), kind);
    }
    res.status(upstream.status);
    const passthrough = ['content-type','cache-control','retry-after','x-request-id'];
    for (const h of passthrough) { const v = upstream.headers.get(h); if (v) res.set(h, v); }

    let capturedText = '';
    if (upstream.body) {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!isImage && capturedText.length < 200_000) capturedText += decoder.decode(value, { stream: true });
        if (!res.write(Buffer.from(value))) await new Promise(resolve => res.once('drain', resolve));
      }
    }
    res.end();

    if (!isImage) {
      const parsed = parseUsageFromPayload(capturedText);
      const usage = parsed || {
        inputTokens: approxInputTokens,
        cachedInputTokens: 0,
        outputTokens: estimateTokensFromText(capturedText),
      };
      recordTokenUsage({
        requestId: req.requestId,
        userId: req.user.id,
        provider: providerName,
        model: activeModel,
        feature: String(req.get('X-SixMinds-Feature') || 'chat'),
        inputTokens: usage.inputTokens,
        cachedInputTokens: usage.cachedInputTokens,
        outputTokens: usage.outputTokens,
        status: upstream.ok ? 'ok' : `http_${upstream.status}`,
      });
    }
  } catch (error) {
    if (!res.headersSent) {
      const timedOut = error.name === 'AbortError';
      res.status(timedOut ? 504 : 502).json({
        error: timedOut ? 'The AI provider timed out. Please retry.' : 'Could not connect to the AI provider.',
        requestId: req.requestId,
      });
    } else {
      res.end();
    }
  } finally { clearTimeout(timer); }
}

app.get('/health', (_req, res) => {
  const spent = getMonthlySpendUsd();
  res.json({
    ok: true,
    service: '6minds-api',
    time: new Date().toISOString(),
    primaryProvider: OPENAI_KEY ? 'openai' : (POLLINATIONS_KEY ? 'pollinations' : 'none'),
    lunaConfigured: !!OPENAI_KEY,
    lunaModel: LUNA_MODEL,
    providerConfigured: !!(OPENAI_KEY || POLLINATIONS_KEY),
    killSwitchActive: runtimeKillSwitch,
    budgetStatus: GLOBAL_BUDGET_USD > 0 ? (spent >= GLOBAL_BUDGET_USD ? 'exhausted' : 'ok') : 'unbounded',
  });
});
app.get('/api/usage', (req, res) => {
  const raw = req.get('X-Auth-Token');
  if (!raw) return res.status(401).set('X-Auth-Required','1').json({ error: 'Sign in required.' });
  const user = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hashToken(raw), new Date().toISOString());
  if (!user) return res.status(401).set('X-Auth-Required','1').json({ error: 'Session expired.' });
  res.json(usagePayload(user));
});
// ---- Website fetch: pull real text from a user-referenced site so the AI
// uses actual details (dates, venue, contacts) instead of inventing them ----
function assertPublicHttpUrl(u) {
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http(s) URLs can be fetched.');
  if (u.username || u.password) throw new Error('URLs with embedded credentials are not allowed.');
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h === '::1' || h === '[::1]') throw new Error('Local addresses cannot be fetched.');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) throw new Error('Private IP addresses cannot be fetched.');
  }
  return u;
}
function normalizeSiteUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Missing URL.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return assertPublicHttpUrl(new URL(s));
}
function htmlToText(html) {
  let s = String(html || '');
  const title = ((s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .trim();
  s = s
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\sS]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return { title, text: s };
}
app.post('/api/site-info', auth, async (req, res) => {
  const rawUrls = Array.isArray(req.body?.urls) ? req.body.urls : (req.body?.url ? [req.body.url] : []);
  const urls = [];
  for (const r of rawUrls.slice(0, 3)) {
    try { urls.push(normalizeSiteUrl(r)); } catch (e) { /* skip invalid candidates */ }
  }
  if (!urls.length) return res.status(400).json({ error: 'Provide a valid http(s) URL to fetch.' });
  const results = [];
  for (const u of urls) {
    try {
      const r = await fetch(u, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SixMindsBot/1.0)', Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' },
      });
      assertPublicHttpUrl(new URL(r.url));
      if (!r.ok) { results.push({ url: u.href, error: `HTTP ${r.status}` }); continue; }
      let buf;
      if (r.body && typeof r.body.getReader === 'function') {
        const reader = r.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(Buffer.from(value));
          total += value.length;
          if (total > 1000000) { reader.cancel().catch(() => {}); break; }
        }
        buf = Buffer.concat(chunks);
      } else {
        buf = Buffer.from(await r.arrayBuffer());
      }
      const { title, text } = htmlToText(buf.toString('utf8'));
      results.push({ url: u.href, finalUrl: r.url, title, text: text.slice(0, 8000), truncated: text.length > 8000 });
    } catch (e) {
      results.push({ url: u.href, error: e.message });
    }
  }
  res.json({ results });
});

// ---- Web search (deep-search source): Brave results, trusted-ranked ----
const SEARCH_TRUSTED = ['wikipedia.org', 'bbc.com', 'reuters.com', 'apnews.com', 'theguardian.com', 'herald.co.zw', 'newsday.co.zw', 'chronicle.co.zw', 'techzim.co.zw', 'zimlive.com', 'itweb.co.za', 'techcentral.co.za'];
const SEARCH_DEPRIORITIZE = ['facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'tiktok.com', 'reddit.com', 'quora.com', 'linkedin.com'];
function searchTrustScore(urlStr, queryTokens) {
  let host = '';
  try { host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return -50; }
  let score = 0;
  const brandTokens = (queryTokens || []).filter((w) => w.length > 3 && !['about', 'from', 'with', 'tell', 'find', 'search', 'information'].includes(w));
  if (brandTokens.some((w) => host.includes(w))) score += 60;
  if (host.endsWith('.gov.zw') || host.includes('.gov.') || host.endsWith('.gov')) score += 40;
  if (SEARCH_TRUSTED.some((d) => host === d || host.endsWith('.' + d))) score += 30;
  if (SEARCH_DEPRIORITIZE.some((d) => host === d || host.endsWith('.' + d))) score -= 25;
  return score;
}
function decodeSearchEntities(s) {
  return String(s || '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
async function resolveSearchRedirect(goUrl) {
  try {
    const r = await fetch(goUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SixMindsBot/1.0)' },
    });
    try { if (r.body && r.body.cancel) await r.body.cancel(); } catch (e) {}
    const finalUrl = r.url || goUrl;
    assertPublicHttpUrl(new URL(finalUrl));
    return finalUrl;
  } catch (e) {
    return goUrl;
  }
}
app.post('/api/web-search', auth, async (req, res) => {
  const query = String(req.body?.query || '').trim().slice(0, 200);
  if (query.length < 2) return res.status(400).json({ error: 'Provide a search query.' });
  const results = [];
  const searchUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
  const stripTags = (s) => decodeSearchEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const seenUrls = new Set();
  const pushResult = (item) => {
    if (!item || !/^https?:\/\//i.test(item.url || '')) return;
    const key = item.url.toLowerCase();
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    results.push(item);
  };
  // 1) DuckDuckGo HTML results (uddg redirect params decode to real links)
  try {
    const r = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query), {
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': searchUA, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' },
    });
    if (r.ok) {
      const html = await r.text();
      const chunks = html.split('result__a');
      for (const chunk of chunks.slice(1, 11)) {
        const hrefMatch = chunk.match(/href="[^"]*?[?&]uddg=([^&"]+)/);
        if (!hrefMatch) continue;
        let realUrl = '';
        try { realUrl = decodeSearchEntities(decodeURIComponent(hrefMatch[1])); } catch (e) { continue; }
        const titleMatch = chunk.match(/>([\s\S]*?)<\/a>/);
        const snipMatch = chunk.match(/result__snippet[^>]*>([\s\S]*?)<\/a>/);
        pushResult({
          title: stripTags(titleMatch && titleMatch[1] ? titleMatch[1] : '').slice(0, 160) || realUrl,
          url: realUrl,
          snippet: stripTags(snipMatch && snipMatch[1] ? snipMatch[1] : '').slice(0, 400),
          source: '',
        });
      }
    }
  } catch (e) { /* next source */ }
  // 2) Brave results (fallback when DDG found nothing; may rate-limit)
  if (!results.length) {
    try {
      const url = 'https://search.brave.com/search?q=' + encodeURIComponent(query) + '&source=web';
      const r = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': searchUA, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' },
      });
      if (r.ok) {
        const html = await r.text();
        const chunks = html.split('result-body');
        for (const chunk of chunks.slice(1, 10)) {
          const hrefMatch = chunk.match(/href="(\/go\/v1\/[^"]+|https?:\/\/[^"]+)"/);
          const titleMatch = chunk.match(/class="title[^"]*"[^>]*title="([^"]+)"/) || chunk.match(/<div class="title[^>]*>([\s\S]*?)<\/div>/);
          const snipMatch = chunk.match(/generic-snippet[\s\S]*?<div class="content[^>]*>([\s\S]*?)<\/div>/);
          const srcMatch = chunk.match(/site-name-content[^>]*><div[^>]*>([^<]+)<\/div>/);
          if (!hrefMatch) continue;
          const goUrl = hrefMatch[1].startsWith('/') ? 'https://search.brave.com' + hrefMatch[1] : hrefMatch[1];
          pushResult({
            title: decodeSearchEntities((titleMatch && titleMatch[1] ? titleMatch[1] : '').replace(/<[^>]+>/g, ' ')).trim() || decodeSearchEntities(srcMatch && srcMatch[1] ? srcMatch[1] : '').trim() || 'Result',
            url: goUrl,
            snippet: stripTags(snipMatch && snipMatch[1] ? snipMatch[1] : '').slice(0, 400),
            source: decodeSearchEntities(srcMatch && srcMatch[1] ? srcMatch[1] : '').trim(),
          });
        }
      }
    } catch (e) { /* fall through to instant-answer fallback */ }
  }
  if (!results.length) {
    try {
      const r = await fetch('https://api.duckduckgo.com/?q=' + encodeURIComponent(query) + '&format=json&no_html=1&skip_disambig=1', {
        signal: AbortSignal.timeout(10000),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SixMindsBot/1.0)' },
      });
      if (r.ok) {
        const d = await r.json();
        const abs = String(d.AbstractText || '').trim();
        const absUrl = String(d.AbstractURL || '').trim();
        if (abs && absUrl) results.push({ title: String(d.Heading || query), url: absUrl, snippet: abs.slice(0, 400), source: String(d.AbstractSource || 'DuckDuckGo') });
        const rel = Array.isArray(d.RelatedTopics) ? d.RelatedTopics : [];
        for (const it of rel.slice(0, 4)) {
          if (it && it.FirstURL && it.Text) results.push({ title: String(it.Text).split(' - ')[0].slice(0, 120), url: String(it.FirstURL), snippet: String(it.Text).slice(0, 400), source: String(it.Name || 'DuckDuckGo') });
        }
      }
    } catch (e) { /* no results */ }
  }
  if (!results.length) return res.json({ query, results: [] });
  const top = results.slice(0, 8);
  await Promise.all(top.map(async (item) => {
    if (/search\.brave\.com\/go\//.test(item.url)) item.url = await resolveSearchRedirect(item.url);
  }));
  const tokens = query.toLowerCase().match(/[a-z0-9]+/g) || [];
  const seen = new Set();
  const ranked = top
    .map((item, idx) => ({ ...item, _score: searchTrustScore(item.url, tokens), _idx: idx }))
    .filter((item) => { if (seen.has(item.url)) return false; seen.add(item.url); return true; })
    .sort((a2, b2) => (b2._score - a2._score) || (a2._idx - b2._idx))
    .slice(0, 8)
    .map((item) => { const { _score, _idx, ...rest } = item; return { ...rest, trusted: _score >= 25 }; });
  res.json({ query, results: ranked });
});

// ---- Universal creation: file generation engines + artifact manager ----
// Phase 1: document (DOCX), PDF, spreadsheet (XLSX), presentation (PPTX),
// ZIP project and HTML artifacts. Content is drafted by the configured chat
// model as structured JSON, rendered by real document libraries, validated,
// stored per-user, and served through authenticated download endpoints.
// Usage (Phase 1): one 'chat' unit reserved per generation, refunded on
// failure (proper per-format generation quotas land with Phase 5).
const GEN_STORAGE_DIR = path.join(__dirname, 'storage', 'generated');
fs.mkdirSync(GEN_STORAGE_DIR, { recursive: true });
db.exec(`
CREATE TABLE IF NOT EXISTS generation_jobs (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
  prompt TEXT, error_message TEXT, created_at TEXT NOT NULL, completed_at TEXT
);
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, job_id TEXT, filename TEXT NOT NULL,
  format TEXT NOT NULL, mime_type TEXT NOT NULL, storage_path TEXT NOT NULL,
  file_size INTEGER NOT NULL, validation_status TEXT, created_at TEXT NOT NULL
);`);

const RETRYABLE_UPSTREAM_STATUS = new Set([429, 502, 503, 504]);

async function fetchWithRetry(url, init = {}, { retries = 2, baseDelayMs = 500 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (init.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    try {
      const res = await fetch(url, init);
      if (!RETRYABLE_UPSTREAM_STATUS.has(res.status) || attempt === retries) return res;
      const retryAfterSec = Number(res.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 5000)
        : baseDelayMs * (2 ** attempt) + Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    } catch (err) {
      lastErr = err;
      if (err?.name === 'AbortError' || attempt === retries) throw err;
      const waitMs = baseDelayMs * (2 ** attempt) + Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  throw lastErr || new Error('Upstream request failed');
}

async function callChatJson(system, userText, maxTokens = 3072) {
  const useOpenAI = (PRIMARY_AI_PROVIDER === 'openai' || !!OPENAI_KEY) && !!OPENAI_KEY;
  const apiKey = useOpenAI ? OPENAI_KEY : POLLINATIONS_KEY;
  if (!apiKey) throw new Error('AI provider is not configured on the server.');
  const base = useOpenAI ? OPENAI_BASE : POLLINATIONS_BASE;
  const r = await fetchWithRetry(base.replace(/\/$/, '') + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: LUNA_MODEL,
      stream: false,
      max_completion_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: userText }],
    }),
    signal: AbortSignal.timeout(120000),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`AI provider returned HTTP ${r.status}.`);
  const content = d && d.choices && d.choices[0] && d.choices[0].message ? String(d.choices[0].message.content || '') : '';
  const cleaned = content.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI did not return structured content for the file.');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function genSlug(s) {
  const slug = String(s || 'file').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return slug || 'file';
}
function genExtMime(kind) {
  switch (kind) {
    case 'document': return ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    case 'pdf': return ['pdf', 'application/pdf'];
    case 'spreadsheet': return ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
    case 'presentation': return ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'];
    case 'zip': return ['zip', 'application/zip'];
    case 'html': return ['html', 'text/html'];
    case 'diagram': return ['svg', 'image/svg+xml'];
    case 'chart': return ['svg', 'image/svg+xml'];
    default: return ['txt', 'text/plain'];
  }
}

const GEN_SYSTEMS = {
  document: 'You generate structured document content. Reply with ONLY JSON: {"title":string,"sections":[{"heading":string,"paragraphs":[string],"bullets":[string],"table":{"headers":[string],"rows":[[string]]}}]}. Omit fields you do not need. Complete professional content, no placeholders like [Your Name]. Use facts from the supplied context; never invent contact details that were not provided — omit them. Sections must be complete (never empty): at least two sections with full paragraphs.',
  pdf: 'You generate structured document content. Reply with ONLY JSON: {"title":string,"sections":[{"heading":string,"paragraphs":[string],"bullets":[string],"table":{"headers":[string],"rows":[[string]]}}]}. Omit fields you do not need. Complete professional content, no placeholders. Use facts from the supplied context; never invent contact details that were not provided. Sections must be complete (never empty): at least two sections with full paragraphs.',
  spreadsheet: 'You generate structured spreadsheet content. Reply with ONLY JSON: {"title":string,"sheetName":string,"headers":[string],"rows":[[string|number]],"notes":[string]}. Rows are arrays aligned with headers; numeric values are numbers, not strings. Include a totals row where appropriate.',
  presentation: 'You generate presentation content. Reply with ONLY JSON: {"title":string,"subtitle":string,"slides":[{"title":string,"bullets":[string],"notes":string}]}. Create 5-9 slides with short, readable bullet points and a brief speaker note for each slide.',
  zip: 'You generate a complete small project as files. Reply with ONLY JSON: {"title":string,"files":[{"path":string,"content":string}]}. Include a README.md describing the project, complete usable source files (no empty files, no placeholders), and relative paths only (e.g. "index.html", "src/app.js"). Keep every file concise so the whole JSON fits in one reply.',
  html: 'You generate a complete standalone web page. Reply with ONLY JSON: {"title":string,"html":string}. The html must be a full <!DOCTYPE html> document with inline <style> and any <script> inline, no external requests, professional design.',
  diagram: 'You generate structured diagram content. Reply with ONLY JSON: {"title":string,"type":"flowchart|er|mindmap","nodes":[{"id":string,"label":string}],"edges":[{"from":string,"to":string,"label":string}]}. Node ids short (a,b,c). Labels concise; ER entity labels may include attribute lines separated by \\n (first line = entity name). Use supplied context facts.',
  chart: 'You generate structured chart data. Reply with ONLY JSON: {"title":string,"type":"bar|line|pie","labels":[string],"values":[number],"unit":string,"dataNote":string}. Use the exact numbers the user supplied when given; if you must illustrate with plausible values, say so in dataNote ("Illustrative values").',
};

async function buildDocx(content) {
  const BLUE = '1D4ED8';
  const GREY = '64748B';
  const sections = Array.isArray(content.sections) ? content.sections : [];
  const children = [];
  // Cover page
  children.push(new Paragraph({ spacing: { before: 2600 } }));
  if (content.title) {
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: String(content.title), bold: true, size: 52, color: BLUE, font: 'Calibri' })],
      spacing: { after: 240 },
    }));
  }
  if (content.subtitle) {
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: String(content.subtitle), size: 28, color: GREY, font: 'Calibri' })],
      spacing: { after: 320 },
    }));
  }
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: '\u2500'.repeat(28), color: '93C5FD', size: 20 })],
    spacing: { after: 320 },
  }));
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), size: 22, color: GREY, font: 'Calibri' })],
  }));
  children.push(new Paragraph({ pageBreakBefore: true }));
  // Table of contents (Word updates fields on open)
  if (sections.length >= 3) {
    children.push(new Paragraph({ text: 'Table of Contents', heading: HeadingLevel.HEADING_1 }));
    children.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }));
    children.push(new Paragraph({ pageBreakBefore: true }));
  }
  const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1', space: 0 };
  const tableBorders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder, insideHorizontal: cellBorder, insideVertical: cellBorder };
  for (const sec of sections) {
    if (sec.heading) {
      children.push(new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun({ text: String(sec.heading), bold: true, size: 32, color: BLUE, font: 'Calibri' })],
        spacing: { before: 260, after: 140 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '93C5FD', space: 4 } },
      }));
    }
    for (const p of sec.paragraphs || []) {
      children.push(new Paragraph({
        alignment: AlignmentType.JUSTIFY,
        children: [new TextRun({ text: String(p), size: 22, font: 'Calibri' })],
        spacing: { after: 140, line: 300 },
      }));
    }
    for (const b of sec.bullets || []) {
      children.push(new Paragraph({
        children: [new TextRun({ text: String(b), size: 22, font: 'Calibri' })],
        bullet: { level: 0 },
        spacing: { after: 80, line: 300 },
      }));
    }
    if (sec.table && Array.isArray(sec.table.headers) && sec.table.headers.length) {
      const headers = sec.table.headers.map(String);
      const colWidths = Array.isArray(sec.table.colWidths) && sec.table.colWidths.length === headers.length ? sec.table.colWidths : null;
      const allRows = [headers, ...(sec.table.rows || []).map((r) => headers.map((_, ci) => String((r && r[ci]) ?? '')))];
      const cellParagraphs = (text, isHeader) => {
        const lines = String(text || '').split('\n');
        return lines.map((ln, li) => {
          const isSubLabel = !isHeader && /^(ASSUMED KNOWLEDGE|INTRODUCTION|STEP \d+|CONCLUSION|Week \d+|L\s*\d+(?:\s*&\s*\d+)?|\d{2}\/\d{2}\/\d{2})$/i.test(ln.trim());
          return new Paragraph({
            children: [new TextRun({
              text: ln,
              bold: isHeader || isSubLabel,
              size: isHeader ? 19 : 18,
              font: 'Calibri',
              color: isHeader ? '1E3A8A' : '111827',
            })],
            spacing: { after: li === lines.length - 1 ? 40 : 24, line: 240 },
          });
        });
      };
      children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: tableBorders,
        rows: allRows.map((r, ri) => new TableRow({
          tableHeader: ri === 0,
          cantSplit: ri > 0,
          children: r.map((cell, ci) => new TableCell({
            width: colWidths ? { size: colWidths[ci], type: WidthType.PERCENTAGE } : undefined,
            shading: ri === 0 ? { fill: 'DBEAFE' } : (ri % 2 === 0 ? { fill: 'F8FAFC' } : undefined),
            margins: { top: 80, bottom: 80, left: 100, right: 100 },
            children: cellParagraphs(cell, ri === 0),
          })),
        })),
      }));
      children.push(new Paragraph({ spacing: { after: 160 } }));
    }
  }
  if (!children.length) children.push(new Paragraph({ children: [new TextRun({ text: String(content.title || 'Document'), size: 22 })] }));
  const doc = new Document({
    settings: { updateFields: true },
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 }, paragraph: { lineSpacing: 1.25 } },
        heading1: { run: { font: 'Calibri', size: 32, bold: true, color: BLUE }, paragraph: { spacing: { before: 260, after: 140 } } },
        heading2: { run: { font: 'Calibri', size: 28, bold: true, color: '111827' }, paragraph: { spacing: { before: 200, after: 100 } } },
      },
    },
    sections: [{
      properties: {
        titlePage: true,
        page: {
          size: content.landscape ? { orientation: PageOrientation.LANDSCAPE } : undefined,
          margin: content.landscape ? { top: 720, bottom: 720, left: 720, right: 720 } : { top: 1134, bottom: 1134, left: 1276, right: 1276 },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [new TextRun({ text: String(content.title || ''), size: 18, color: '94A3B8', font: 'Calibri' })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({ text: 'Page ', size: 18, color: '94A3B8', font: 'Calibri' }),
              new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '94A3B8', font: 'Calibri' }),
              new TextRun({ text: ' of ', size: 18, color: '94A3B8', font: 'Calibri' }),
              new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 18, color: '94A3B8', font: 'Calibri' }),
            ],
          })],
        }),
      },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}

function buildPdf(content) {
  return new Promise((resolve, reject) => {
    try {
      const margin = content.landscape ? 40 : 56;
      const doc = new PDFDocument({ size: 'A4', layout: content.landscape ? 'landscape' : 'portrait', margin, bufferPages: true });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const BLUE = '#1d4ed8';
      const INK = '#111827';
      const GREY = '#64748b';
      const BODY = '#222222';
      const pageBottom = () => doc.page.height - margin - 24;
      const usable = doc.page.width - margin * 2;
      const sections = Array.isArray(content.sections) ? content.sections : [];
      let manualPage = 1;
      const newPage = () => { doc.addPage(); manualPage++; };
      // Cover page
      doc.moveDown(content.landscape ? 4 : 7);
      if (content.title) {
        doc.font('Helvetica-Bold').fontSize(26).fillColor(BLUE).text(String(content.title), { align: 'center' });
        doc.moveDown(0.6);
      }
      if (content.subtitle) {
        doc.font('Helvetica').fontSize(14).fillColor(GREY).text(String(content.subtitle), { align: 'center' });
        doc.moveDown(0.5);
      }
      const cx = doc.page.width / 2;
      doc.strokeColor('#93c5fd').lineWidth(2).moveTo(cx - 90, doc.y + 4).lineTo(cx + 90, doc.y + 4).stroke();
      doc.moveDown(1.4);
      doc.font('Helvetica').fontSize(11).fillColor(GREY).text(
        new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
        { align: 'center' }
      );
      // Contents page placeholder (filled in once heading pages are known)
      let tocPageIndex = -1;
      if (sections.length >= 3) {
        newPage();
        tocPageIndex = manualPage - 1;
        doc.font('Helvetica-Bold').fontSize(18).fillColor(BLUE).text('Table of Contents');
        doc.moveDown(0.8);
      }
      // Content pages
      newPage();
      const headingPages = [];
      sections.forEach((sec, si) => {
        if (sec.heading) {
          if (doc.y > pageBottom() - 60) newPage();
          headingPages[si] = manualPage;
          doc.font('Helvetica-Bold').fontSize(15).fillColor(BLUE).text(String(sec.heading));
          const hy = doc.y + 3;
          doc.strokeColor('#93c5fd').lineWidth(1.2).moveTo(margin, hy).lineTo(doc.page.width - margin, hy).stroke();
          doc.moveDown(0.55);
        }
        for (const p of sec.paragraphs || []) {
          if (doc.y > pageBottom() - 30) newPage();
          doc.font('Helvetica').fontSize(10.5).fillColor(BODY).text(String(p), { align: 'justify', lineGap: 4 });
          doc.moveDown(0.45);
        }
        for (const b of sec.bullets || []) {
          if (doc.y > pageBottom() - 24) newPage();
          doc.font('Helvetica').fontSize(10.5).fillColor(BODY).text('\u2022  ' + String(b), { indent: 14, lineGap: 3 });
          doc.moveDown(0.28);
        }
        if (sec.table && Array.isArray(sec.table.headers) && sec.table.headers.length) {
          const headers = sec.table.headers.map(String);
          const cols = headers.length;
          const pcts = Array.isArray(sec.table.colWidths) && sec.table.colWidths.length === cols ? sec.table.colWidths : null;
          const colWidthsPx = pcts ? pcts.map((p) => (usable * p) / 100) : Array(cols).fill(usable / cols);
          const colOffsets = [];
          let accX = margin;
          for (let ci = 0; ci < cols; ci++) { colOffsets.push(accX); accX += colWidthsPx[ci]; }

          const drawTableRow = (r, isHeader, rowIdx) => {
            const fontSize = isHeader ? 9 : 8.5;
            doc.font(isHeader ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
            const heights = headers.map((_, ci) => {
              const txt = String((r && r[ci]) ?? '');
              return doc.heightOfString(txt, { width: Math.max(20, colWidthsPx[ci] - 10), lineGap: 2 });
            });
            const rowH = Math.max(22, Math.min(pageBottom() - margin - 24, Math.max(...heights) + 12));
            if (doc.y + rowH > pageBottom()) {
              newPage();
              if (!isHeader) drawTableRow(headers, true, 0);
            }
            const y = doc.y;
            if (isHeader) doc.rect(margin, y, usable, rowH).fill('#dbeafe');
            else if (rowIdx % 2 === 0) doc.rect(margin, y, usable, rowH).fill('#f8fafc');
            doc.strokeColor('#cbd5e1').lineWidth(0.5).rect(margin, y, usable, rowH).stroke();
            headers.forEach((_, ci) => {
              if (ci > 0) {
                doc.strokeColor('#e2e8f0').moveTo(colOffsets[ci], y).lineTo(colOffsets[ci], y + rowH).stroke();
              }
              doc.font(isHeader ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize).fillColor(isHeader ? '#1e3a8a' : INK)
                .text(String((r && r[ci]) ?? ''), colOffsets[ci] + 5, y + 6, { width: Math.max(20, colWidthsPx[ci] - 10), height: rowH - 8, lineGap: 2 });
            });
            doc.y = y + rowH;
            doc.x = margin;
          };

          drawTableRow(headers, true, 0);
          (sec.table.rows || []).forEach((r, ri) => drawTableRow(r, false, ri + 1));
          doc.moveDown(0.8);
        }
        doc.moveDown(0.4);
      });
      // Fill the contents page now that heading pages are known
      if (tocPageIndex >= 0) {
        doc.switchToPage(tocPageIndex);
        doc.y = margin + 44;
        doc.x = margin;
        sections.forEach((sec, si) => {
          if (!sec.heading) return;
          doc.font('Helvetica').fontSize(12).fillColor(INK).text(`${si + 1}.  ${sec.heading}`, { continued: true });
          doc.text(String(headingPages[si] || ''), { align: 'right' });
          doc.moveDown(0.4);
        });
      }
      // Running header/footer on every page after the cover
      const range = doc.bufferedPageRange();
      for (let i = 1; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        if (content.title) {
          doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(String(content.title).slice(0, 85), margin, 22, { align: 'right', width: usable, lineBreak: false });
        }
        doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(`Page ${i + 1} of ${range.count}`, margin, doc.page.height - 32, { align: 'center', width: usable, lineBreak: false });
      }
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

async function buildXlsx(content) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(String(content.sheetName || 'Sheet1').slice(0, 31) || 'Sheet1');
  let headers = Array.isArray(content.headers) ? content.headers.map(String) : [];
  const rawRows = Array.isArray(content.rows) ? content.rows : [];
  if (!headers.length && rawRows.length && rawRows[0] && typeof rawRows[0] === 'object' && !Array.isArray(rawRows[0])) {
    headers = Object.keys(rawRows[0]);
  }
  if (!headers.length) headers = ['Item', 'Value'];
  const normRows = rawRows.map((r) => {
    if (Array.isArray(r)) return headers.map((_, ci) => r[ci] ?? '');
    if (r && typeof r === 'object') return headers.map((h) => r[h] ?? '');
    return headers.map(() => '');
  });
  // Column widths from content (bounded)
  ws.columns = headers.map((h, ci) => {
    let maxLen = String(h).length;
    for (const r of normRows) maxLen = Math.max(maxLen, String(r[ci] ?? '').length);
    return { header: h, key: h, width: Math.max(12, Math.min(60, maxLen + 3)) };
  });
  let rowCursor = 1;
  const thin = { style: 'thin', color: { argb: 'FFCBD5E1' } };
  const allBorders = { top: thin, left: thin, bottom: thin, right: thin };
  if (content.title) {
    ws.mergeCells(1, 1, 1, headers.length);
    const t = ws.getCell(1, 1);
    t.value = String(content.title);
    t.font = { size: 16, bold: true, color: { argb: 'FF1D4ED8' } };
    ws.getRow(1).height = 24;
    rowCursor = 2;
    if (content.subtitle) {
      ws.mergeCells(rowCursor, 1, rowCursor, headers.length);
      const sCell = ws.getCell(rowCursor, 1);
      sCell.value = String(content.subtitle);
      sCell.font = { size: 11, italic: true, color: { argb: 'FF64748B' } };
      rowCursor++;
    }
    rowCursor++; // blank spacer row
  }
  const headerRow = rowCursor;
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: headers.length } };
  ws.views = [{ state: 'frozen', ySplit: headerRow }];
  const headRow = ws.getRow(headerRow);
  headers.forEach((h, ci) => {
    const cell = headRow.getCell(ci + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = allBorders;
  });
  headRow.height = 20;
  let rIdx = headerRow + 1;
  normRows.forEach((r, ri) => {
    const row = ws.getRow(rIdx);
    const isTotal = ri === normRows.length - 1 && /total|sum/i.test(String(r[0] ?? ''));
    r.forEach((v, ci) => {
      const cell = row.getCell(ci + 1);
      cell.value = v;
      cell.font = { size: 11, bold: isTotal, color: { argb: 'FF111827' } };
      if (ri % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      cell.alignment = { vertical: 'middle', wrapText: true, horizontal: typeof v === 'number' ? 'right' : 'left' };
      cell.border = isTotal
        ? { top: { style: 'medium', color: { argb: 'FF1D4ED8' } }, left: thin, bottom: thin, right: thin }
        : allBorders;
      if (typeof v === 'number' && Number.isFinite(v)) cell.numFmt = '#,##0.00';
    });
    row.height = 18;
    rIdx++;
  });
  for (const n of content.notes || []) {
    ws.getCell(rIdx, 1).value = String(n);
    ws.getCell(rIdx, 1).font = { size: 10, italic: true, color: { argb: 'FF64748B' } };
    rIdx++;
  }
  ws.pageSetup = { orientation: headers.length > 5 ? 'landscape' : 'portrait', fitToPage: true, paperSize: 9 };
  ws.sheetProperties.pageSetUpPr = { fitToPage: true };
  return wb.xlsx.writeBuffer();
}

async function buildPptx(content) {
  const pptx = new PptxGenJS();
  try {
    pptx.defineLayout({ name: 'WIDE', width: 13.33, height: 7.5 });
    pptx.layout = 'WIDE';
  } catch (e) { /* default layout */ }
  pptx.title = String(content.title || 'Presentation');
  const totalSlides = 1 + (content.slides || []).length;
  // Title slide with brand accent bar
  const titleSlide = pptx.addSlide();
  titleSlide.addShape(pptx.shapes.RECTANGLE, { x: 0, y: 0, w: 0.22, h: 7.5, fill: { color: '1D4ED8' }, line: { type: 'none' } });
  titleSlide.addText(String(content.title || 'Presentation'), { x: 0.9, y: 2.7, w: 11.4, h: 1.3, fontSize: 42, bold: true, color: '111827' });
  if (content.subtitle) {
    titleSlide.addText(String(content.subtitle), { x: 0.9, y: 4.1, w: 11.4, h: 0.8, fontSize: 20, color: '64748B' });
  }
  (content.slides || []).forEach((sl, idx) => {
    const slide = pptx.addSlide();
    slide.addShape(pptx.shapes.RECTANGLE, { x: 0, y: 0, w: 13.33, h: 0.14, fill: { color: '1D4ED8' }, line: { type: 'none' } });
    slide.addText(String(sl.title || 'Slide'), { x: 0.7, y: 0.45, w: 11.9, h: 0.9, fontSize: 30, bold: true, color: '111827' });
    const bullets = (sl.bullets || []).map((t) => ({ text: String(t), options: { bullet: true, breakLine: true, paraSpaceAfter: 10 } }));
    if (bullets.length) {
      slide.addText(bullets, { x: 0.85, y: 1.6, w: 11.6, h: 5.0, fontSize: 18, valign: 'top', color: '222222', lineSpacingMultiple: 1.15 });
    }
    slide.addText(String(content.title || '').slice(0, 50), { x: 0.7, y: 7.05, w: 8, h: 0.3, fontSize: 10, color: '94A3B8' });
    slide.addText(`${idx + 2} / ${totalSlides}`, { x: 11.6, y: 7.05, w: 1.1, h: 0.3, fontSize: 10, color: '94A3B8', align: 'right' });
    if (sl.notes) {
      try { slide.addNotes(String(sl.notes)); } catch (e) { /* older pptxgenjs */ }
    }
  });
  return pptx.write({ outputType: 'nodebuffer' });
}

async function buildZip(content) {
  const zip = new JSZip();
  const files = Array.isArray(content.files) ? content.files : [];
  let count = 0;
  for (const f of files) {
    const rel = String((f && f.path) || '').replace(/\\/g, '/').replace(/^\//, '');
    if (!rel || rel.split('/').includes('..')) continue; // path-traversal guard
    const body = String((f && f.content) ?? '');
    zip.file(rel, body);
    count++;
  }
  if (!count) throw new Error('Generated project contained no files.');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function buildHtml(content) {
  let html = String(content.html || '').trim();
  if (!/<html[\s>]/i.test(html)) {
    html = `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${String(content.title || 'Page').replace(/</g, '&lt;')}</title></head><body>${html}</body></html>`;
  }
  return Buffer.from(html, 'utf8');
}

const GEN_BUILDERS = {
  document: buildDocx,
  pdf: buildPdf,
  spreadsheet: buildXlsx,
  presentation: buildPptx,
  zip: buildZip,
  html: buildHtml,
  diagram: async (c) => buildDiagramSvg(c),
  chart: async (c) => buildChartSvg(c),
};

async function validateGenBuffer(kind, buf) {
  if (!buf || buf.length < 256) return { ok: false, reason: 'output too small' };
  if (kind === 'pdf') {
    const headOk = buf.subarray(0, 4).toString() === '%PDF';
    const tail = buf.subarray(Math.max(0, buf.length - 64)).toString('latin1');
    return { ok: headOk && tail.includes('%%EOF'), reason: 'pdf truncated or invalid' };
  }
  if (kind === 'html') return { ok: /<html[\s>]/i.test(buf.toString('utf8').slice(0, 2000)), reason: 'missing html document' };
  if (kind === 'diagram' || kind === 'chart') return { ok: buf.toString('utf8').includes('<svg'), reason: 'missing svg root' };
  try {
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    if (kind === 'document') return { ok: !!zip.file('word/document.xml'), reason: 'missing document body' };
    if (kind === 'spreadsheet') return { ok: names.some((n) => n.startsWith('xl/worksheets/')), reason: 'missing worksheet' };
    if (kind === 'presentation') return { ok: names.some((n) => n.startsWith('ppt/slides/slide')), reason: 'missing slides' };
    return { ok: names.length > 0, reason: 'empty archive' };
  } catch (e) {
    return { ok: false, reason: 'invalid package container' };
  }
}

// Content-substance check: never ship a near-empty file (e.g. a title-only
// PDF produced from a vague follow-up like "I want a pdf").
function generationSubstance(kind, content) {
  if (!content || typeof content !== 'object') return { ok: false, reason: 'no structured content' };
  if (kind === 'document' || kind === 'pdf') {
    const secs = Array.isArray(content.sections) ? content.sections : [];
    const chars = secs.reduce((acc, s) => acc + String(s.heading || '').length
      + (s.paragraphs || []).reduce((x, p) => x + String(p).length, 0)
      + (s.bullets || []).reduce((x, b) => x + String(b).length, 0), 0);
    return chars >= 200 ? { ok: true } : { ok: false, reason: 'sections missing or too little text' };
  }
  if (kind === 'spreadsheet') return Array.isArray(content.rows) && content.rows.length ? { ok: true } : { ok: false, reason: 'no data rows' };
  if (kind === 'presentation') return Array.isArray(content.slides) && content.slides.length >= 2 ? { ok: true } : { ok: false, reason: 'too few slides' };
  return { ok: true };
}

function artifactView(row) {
  return {
    id: row.id,
    filename: row.filename,
    type: row.format,
    format: row.format,
    mime: row.mime_type,
    size: Number(row.file_size || 0),
    validation: row.validation_status,
    created_at: row.created_at,
    download_url: `/api/artifacts/${row.id}/download`,
  };
}

app.post('/api/generate/:kind', auth, async (req, res) => {
  const kind = String(req.params.kind || '').toLowerCase();
  if (!GEN_BUILDERS[kind]) return res.status(404).json({ success: false, error: 'Unknown generation kind.' });
  const prompt = String(req.body?.prompt || '').trim().slice(0, 4000);
  const context = String(req.body?.context || '').slice(0, 6000);
  if (prompt.length < 3) return res.status(400).json({ success: false, error: 'Describe what file to create.' });
  if (!requireConfiguredKey(res)) return;
  if (!checkSpendingGuards(req.user, res)) return;
  const quota = reserveUsage(req.user, 'chat');
  if (!quota.ok) {
    return res.status(429).set('X-Usage-Limit', '1').json({ success: false, error: 'Daily limit reached. Upgrade your plan for more generations.', limit: quota.limit, planLabel: quota.planLabel });
  }
  const jobId = 'job_' + randomUUID().slice(0, 12);
  const artId = 'art_' + randomUUID().slice(0, 12);
  const nowIso = new Date().toISOString();
  db.prepare('INSERT INTO generation_jobs(id,user_id,kind,status,prompt,created_at) VALUES(?,?,?,?,?,?)')
    .run(jobId, req.user.id, kind, 'processing', prompt.slice(0, 500), nowIso);
  const refund = () => {
    try { db.prepare("UPDATE usage SET count=MAX(0,count-1) WHERE user_id=? AND day=? AND kind='chat'").run(req.user.id, today()); } catch (e) {}
  };
  try {
    const planCap = PLAN_LIMITS[effectivePlan(req.user)].maxOutputTokensPerRequest || 3072;
    const tokCap = kind === 'zip' ? 8192 : 4096; // Phase-1 interim: free per-reply cap (1024) truncates document JSON; daily count still limited by reserveUsage
    const genUserMsg = `Request: ${prompt}\n\nConversation context (use established facts; do not invent missing contact details):\n${context || '(none)'}`;
    let content;
    try {
      content = await callChatJson(GEN_SYSTEMS[kind], genUserMsg, tokCap);
    } catch (e1) {
      // One retry with a strict-JSON reminder (truncated/fenced replies are common)
      content = await callChatJson(GEN_SYSTEMS[kind], genUserMsg + '\n\nIMPORTANT: Reply with ONLY one valid JSON object. No markdown fences, no commentary before or after.', tokCap);
    }
    let buf = null;
    for (let attemptN = 0; attemptN < 2 && !buf; attemptN++) {
      if (attemptN > 0) {
        content = await callChatJson(GEN_SYSTEMS[kind], genUserMsg + '\n\nIMPORTANT: The previous attempt was empty or invalid. Produce COMPLETE content now: fill every section with real paragraphs, bullets and tables — never return empty sections.', tokCap);
      }
      const substance = generationSubstance(kind, content);
      if (!substance.ok) {
        if (attemptN === 1) throw new Error(`Generated content was too thin (${substance.reason}). Please try again with more detail in your request.`);
        continue;
      }
      const built = await GEN_BUILDERS[kind](content);
      const v = await validateGenBuffer(kind, built);
      if (v.ok) buf = built;
      else if (attemptN === 1) throw new Error(`Generated file failed validation (${v.reason}).`);
    }
    const [ext, mime] = genExtMime(kind);
    const filename = `${genSlug(content.title || prompt)}.${ext}`;
    const userDir = path.join(GEN_STORAGE_DIR, String(req.user.id));
    fs.mkdirSync(userDir, { recursive: true });
    const storagePath = path.join(userDir, `${artId}_${filename}`);
    fs.writeFileSync(storagePath, buf);
    db.prepare('INSERT INTO artifacts(id,user_id,job_id,filename,format,mime_type,storage_path,file_size,validation_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(artId, req.user.id, jobId, filename, ext, mime, storagePath, buf.length, 'passed', nowIso);
    db.prepare('UPDATE generation_jobs SET status=?, completed_at=? WHERE id=?').run('completed', new Date().toISOString(), jobId);
    res.json({
      success: true,
      job_id: jobId,
      status: 'completed',
      message: 'Your file is ready.',
      artifacts: [{ id: artId, filename, type: kind, format: ext, mime, size: buf.length, validation: 'passed', download_url: `/api/artifacts/${artId}/download` }],
    });
  } catch (e) {
    refund();
    try { db.prepare('UPDATE generation_jobs SET status=?, error_message=? WHERE id=?').run('failed', String(e.message || 'generation failed').slice(0, 300), jobId); } catch (_) {}
    res.status(502).json({ success: false, job_id: jobId, status: 'failed', error: String(e.message || 'File generation failed.') });
  }
});

app.get('/api/artifacts', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM artifacts WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(req.user.id);
  res.json({ artifacts: rows.map(artifactView) });
});

app.get('/api/artifacts/:id/download', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM artifacts WHERE id=?').get(String(req.params.id || ''));
  if (!row || row.user_id !== req.user.id) return res.status(404).json({ error: 'File not found.' });
  if (!fs.existsSync(row.storage_path)) return res.status(404).json({ error: 'File data is no longer available.' });
  if (String(req.query.inline || '') === '1') {
    return res.sendFile(row.storage_path, { headers: { 'Content-Disposition': `inline; filename="${row.filename}"` } });
  }
  res.download(row.storage_path, row.filename);
});

app.delete('/api/artifacts/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM artifacts WHERE id=?').get(String(req.params.id || ''));
  if (!row || row.user_id !== req.user.id) return res.status(404).json({ error: 'File not found.' });
  try { fs.unlinkSync(row.storage_path); } catch (e) {}
  db.prepare('DELETE FROM artifacts WHERE id=?').run(row.id);
  res.json({ ok: true });
});

// ---- Visual intelligence: diagram + chart SVG engines ----
function svgEscape(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildDiagramSvg(content) {
  const nodes = (Array.isArray(content.nodes) ? content.nodes : []).filter((n) => n && n.id).slice(0, 40);
  const byId = new Map(nodes.map((n) => [String(n.id), n]));
  const edges = (Array.isArray(content.edges) ? content.edges : [])
    .filter((e) => e && byId.has(String(e.from)) && byId.has(String(e.to))).slice(0, 60);
  if (!nodes.length) throw new Error('Diagram contained no nodes.');
  const type = String(content.type || 'flowchart').toLowerCase();
  const title = content.title ? String(content.title) : '';
  const titleH = title ? 44 : 0;
  const pad = 24;
  const defs = '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="#2563eb"/></marker></defs>';

  if (type === 'mindmap') {
    const W = 920;
    const H = 560 + titleH;
    const cx = W / 2;
    const cy = H / 2 + titleH / 2;
    const others = nodes.slice(1);
    const pos = new Map();
    pos.set(String(nodes[0].id), { x: cx - 90, y: cy - 26, w: 180, h: 52 });
    others.forEach((n, i) => {
      const a = (i / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2;
      const px = cx + Math.cos(a) * 310;
      const py = cy + Math.sin(a) * 195;
      pos.set(String(n.id), { x: Math.max(8, Math.min(W - 188, px - 90)), y: Math.max(titleH + 8, Math.min(H - 60, py - 26)), w: 180, h: 52 });
    });
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}<rect width="100%" height="100%" fill="#ffffff"/>`;
    if (title) out += `<text x="${pad}" y="${pad + 20}" font-family="Arial" font-size="22" font-weight="bold" fill="#111827">${svgEscape(title)}</text>`;
    const centre = (id) => { const p = pos.get(id); return { x: p.x + p.w / 2, y: p.y + p.h / 2 }; };
    for (const e of edges) {
      const a = centre(String(e.from));
      const b = centre(String(e.to));
      out += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#2563eb" stroke-width="2" marker-end="url(#arr)"/>`;
      if (e.label) out += `<text x="${(a.x + b.x) / 2}" y="${(a.y + b.y) / 2 - 6}" font-family="Arial" font-size="11" fill="#374151" text-anchor="middle">${svgEscape(e.label)}</text>`;
    }
    for (const n of nodes) {
      const p = pos.get(String(n.id));
      out += `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="12" fill="#dbeafe" stroke="#2563eb" stroke-width="1.5"/>`;
      out += `<text x="${p.x + p.w / 2}" y="${p.y + p.h / 2 + 5}" font-family="Arial" font-size="13" font-weight="bold" fill="#111827" text-anchor="middle">${svgEscape(String(n.label || n.id).split('\n')[0].slice(0, 34))}</text>`;
    }
    return Buffer.from(out + '</svg>', 'utf8');
  }

  // Flowchart / ER: layered left-to-right layout by longest path.
  const level = new Map(nodes.map((n) => [String(n.id), 0]));
  for (let iter = 0; iter < nodes.length; iter++) {
    let changed = false;
    for (const e of edges) {
      const lf = level.get(String(e.from)) ?? 0;
      const lt = level.get(String(e.to)) ?? 0;
      if (lt < lf + 1) { level.set(String(e.to), lf + 1); changed = true; }
    }
    if (!changed) break;
  }
  const byLevel = new Map();
  for (const n of nodes) {
    const l = level.get(String(n.id)) ?? 0;
    if (!byLevel.has(l)) byLevel.set(l, []);
    byLevel.get(l).push(n);
  }
  const boxW = 210;
  const gapX = 90;
  const gapY = 30;
  const nodeLines = (n) => String(n.label || n.id).split('\n').slice(0, 6);
  const nodeH = (n) => Math.min(130, 24 + nodeLines(n).length * 16);
  const maxLevel = Math.max(0, ...[...level.values()]);
  let maxColH = 0;
  const colHeights = new Map();
  for (const [l, list] of byLevel) {
    const h = list.reduce((sum, n) => sum + nodeH(n), 0) + Math.max(0, list.length - 1) * gapY;
    colHeights.set(l, h);
    if (h > maxColH) maxColH = h;
  }
  const W = pad * 2 + (maxLevel + 1) * boxW + maxLevel * gapX;
  const H = titleH + pad * 2 + maxColH;
  const pos = new Map();
  for (const [l, list] of byLevel) {
    let y = titleH + pad;
    for (const n of list) {
      pos.set(String(n.id), { x: pad + l * (boxW + gapX), y, w: boxW, h: nodeH(n) });
      y += nodeH(n) + gapY;
    }
  }
  const centre = (id) => { const p = pos.get(id); return p ? { x: p.x + p.w / 2, y: p.y + p.h / 2 } : null; };
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}<rect width="100%" height="100%" fill="#ffffff"/>`;
  if (title) out += `<text x="${pad}" y="${pad + 20}" font-family="Arial" font-size="22" font-weight="bold" fill="#111827">${svgEscape(title)}</text>`;
  for (const e of edges) {
    const pa = pos.get(String(e.from));
    const pb = pos.get(String(e.to));
    if (!pa || !pb) continue;
    const a = centre(String(e.from));
    const b = centre(String(e.to));
    let sx; let sy; let tx; let ty;
    if (pb.x >= pa.x + pa.w - 1) { sx = pa.x + pa.w; sy = a.y; tx = pb.x; ty = b.y; }
    else { sx = a.x; sy = pa.y + pa.h; tx = b.x; ty = pb.y; }
    out += `<line x1="${sx}" y1="${sy}" x2="${tx}" y2="${ty}" stroke="#2563eb" stroke-width="2" marker-end="url(#arr)"/>`;
    if (e.label) out += `<text x="${(sx + tx) / 2}" y="${(sy + ty) / 2 - 6}" font-family="Arial" font-size="11" fill="#374151" text-anchor="middle">${svgEscape(e.label)}</text>`;
  }
  for (const n of nodes) {
    const p = pos.get(String(n.id));
    if (!p) continue;
    out += `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="12" fill="#eff6ff" stroke="#2563eb" stroke-width="1.5"/>`;
    nodeLines(n).forEach((ln, li) => {
      out += `<text x="${p.x + p.w / 2}" y="${p.y + 24 + li * 16}" font-family="Arial" font-size="12" ${li === 0 ? 'font-weight="bold" fill="#111827"' : 'fill="#374151"'} text-anchor="middle">${svgEscape(ln.slice(0, 36))}</text>`;
    });
  }
  return Buffer.from(out + '</svg>', 'utf8');
}

function buildChartSvg(content) {
  const rawType = String(content.type || 'bar').toLowerCase();
  const type = ['bar', 'line', 'pie'].includes(rawType) ? rawType : 'bar';
  const labels = (Array.isArray(content.labels) ? content.labels : []).map(String).slice(0, 12);
  const values = (Array.isArray(content.values) ? content.values : []).map((v) => Number(v) || 0).slice(0, 12);
  if (!labels.length || values.length !== labels.length) throw new Error('Chart needs matching labels and values.');
  const palette = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#9333ea'];
  const title = content.title ? String(content.title) : '';
  const note = content.dataNote ? String(content.dataNote) : '';
  const W = 900;
  const H = 540;
  const titleH = title ? 40 : 12;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#ffffff"/>`;
  if (title) out += `<text x="${W / 2}" y="32" font-family="Arial" font-size="22" font-weight="bold" fill="#111827" text-anchor="middle">${svgEscape(title)}</text>`;

  if (type === 'pie') {
    const total = values.reduce((a2, b2) => a2 + b2, 0);
    if (!(total > 0)) throw new Error('Pie chart values must add up to more than zero.');
    const cx = 320;
    const cy = titleH + (H - titleH) / 2;
    const rad = 170;
    let ang = -Math.PI / 2;
    values.forEach((v, i) => {
      const frac = v / total;
      const a2 = ang + frac * Math.PI * 2;
      const x1 = cx + rad * Math.cos(ang);
      const y1 = cy + rad * Math.sin(ang);
      const x2 = cx + rad * Math.cos(a2);
      const y2 = cy + rad * Math.sin(a2);
      const large = frac > 0.5 ? 1 : 0;
      out += `<path d="M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${rad},${rad} 0 ${large} 1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${palette[i % palette.length]}" stroke="#ffffff" stroke-width="2"/>`;
      ang = a2;
    });
    values.forEach((v, i) => {
      const pct = Math.round((v / total) * 100);
      out += `<rect x="540" y="${titleH + 70 + i * 30}" width="16" height="16" fill="${palette[i % palette.length]}"/>`;
      out += `<text x="564" y="${titleH + 83 + i * 30}" font-family="Arial" font-size="14" fill="#111827">${svgEscape(labels[i])} — ${pct}%</text>`;
    });
  } else {
    const x0 = 80;
    const x1 = W - 40;
    const y0 = titleH + 24;
    const y1 = H - 80;
    const maxV = Math.max(...values, 1) * 1.15;
    const fmt = (num) => (Number.isInteger(num) ? String(num) : num.toFixed(1));
    for (let g = 0; g <= 4; g++) {
      const gy = y1 - ((y1 - y0) * g) / 4;
      const gv = (maxV * g) / 4;
      out += `<line x1="${x0}" y1="${gy.toFixed(1)}" x2="${x1}" y2="${gy.toFixed(1)}" stroke="#e5e7eb" stroke-width="1"/>`;
      out += `<text x="${x0 - 10}" y="${(gy + 4).toFixed(1)}" font-family="Arial" font-size="12" fill="#6b7280" text-anchor="end">${fmt(Math.round(gv * 10) / 10)}</text>`;
    }
    out += `<line x1="${x0}" y1="${y0}" x2="${x0}" y2="${y1}" stroke="#9ca3af" stroke-width="1.5"/>`;
    out += `<line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}" stroke="#9ca3af" stroke-width="1.5"/>`;
    const slot = (x1 - x0) / labels.length;
    if (type === 'bar') {
      values.forEach((v, i) => {
        const bw = slot * 0.6;
        const bx = x0 + i * slot + (slot - bw) / 2;
        const bh = ((y1 - y0) * v) / maxV;
        const by = y1 - bh;
        out += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${palette[i % palette.length]}"/>`;
        out += `<text x="${(bx + bw / 2).toFixed(1)}" y="${(by - 6).toFixed(1)}" font-family="Arial" font-size="13" font-weight="bold" fill="#111827" text-anchor="middle">${fmt(v)}</text>`;
        out += `<text x="${(bx + bw / 2).toFixed(1)}" y="${y1 + 22}" font-family="Arial" font-size="12" fill="#374151" text-anchor="middle">${svgEscape(labels[i].slice(0, 14))}</text>`;
      });
    } else {
      const pts = values.map((v, i) => {
        const px = x0 + slot * (i + 0.5);
        const py = y1 - ((y1 - y0) * v) / maxV;
        return { px, py, v };
      });
      out += `<polyline points="${pts.map((p) => `${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' ')}" fill="none" stroke="#2563eb" stroke-width="3"/>`;
      pts.forEach((p, i) => {
        out += `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="5" fill="#2563eb"/>`;
        out += `<text x="${p.px.toFixed(1)}" y="${(p.py - 12).toFixed(1)}" font-family="Arial" font-size="13" font-weight="bold" fill="#111827" text-anchor="middle">${fmt(p.v)}</text>`;
        out += `<text x="${p.px.toFixed(1)}" y="${y1 + 22}" font-family="Arial" font-size="12" fill="#374151" text-anchor="middle">${svgEscape(labels[i].slice(0, 14))}</text>`;
      });
    }
  }
  if (note) out += `<text x="${W / 2}" y="${H - 12}" font-family="Arial" font-size="12" fill="#9ca3af" text-anchor="middle">${svgEscape(note)}</text>`;
  out += '</svg>';
  return Buffer.from(out, 'utf8');
}

// ---- Universal file understanding: extract text/data from uploads ----
async function extractUploadedFile(filename, buf) {
  const ext = (String(filename || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  if (ext === 'docx') {
    const r = await mammoth.extractRawText({ buffer: buf });
    return { type: 'docx', text: String(r.value || '').slice(0, 16000) };
  }
  if (ext === 'pdf') {
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    let text = '';
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      text += tc.items.map((i) => i.str || '').join(' ') + '\n';
      if (text.length > 16000) break;
    }
    return { type: 'pdf', text: text.slice(0, 16000), pages: pdf.numPages };
  }
  if (ext === 'xlsx' || ext === 'xls') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const sheets = [];
    for (const ws of wb.worksheets) {
      const lines = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        if (lines.length >= 200) return;
        const vals = (row.values || []).slice(1).map((v) => {
          if (v && typeof v === 'object') return v.text ?? v.result ?? '';
          return v ?? '';
        });
        lines.push(vals.join(' | '));
      });
      sheets.push({ name: ws.name, text: lines.join('\n').slice(0, 6000) });
    }
    return { type: ext, sheets, text: sheets.map((s) => `Sheet "${s.name}":\n${s.text}`).join('\n\n').slice(0, 16000) };
  }
  if (ext === 'pptx') {
    const zip = await JSZip.loadAsync(buf);
    const slideNames = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
    const slides = [];
    for (const name of slideNames) {
      const xml = await zip.file(name).async('string');
      const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeSearchEntities(m[1]));
      slides.push({ slide: name.replace(/\D/g, ''), text: texts.join(' ').slice(0, 1500) });
    }
    return { type: 'pptx', slides, text: slides.map((s) => `Slide ${s.slide}: ${s.text}`).join('\n').slice(0, 16000) };
  }
  if (ext === 'zip') {
    const zip = await JSZip.loadAsync(buf);
    const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir).slice(0, 200);
    const textExts = ['txt', 'md', 'html', 'htm', 'js', 'ts', 'json', 'csv', 'xml', 'sql', 'py', 'css', 'svg'];
    const parts = [];
    for (const name of entries) {
      const e2 = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
      if (!textExts.includes(e2)) continue;
      try {
        const f = zip.file(name);
        const content = await f.async('string');
        if (content.length <= 20000) parts.push(`--- ${name} ---\n${content.slice(0, 3000)}`);
      } catch (err) { /* skip unreadable entry */ }
      if (parts.join('\n').length > 12000) break;
    }
    return { type: 'zip', entries, text: parts.join('\n\n').slice(0, 14000) };
  }
  if (['csv', 'txt', 'md', 'html', 'htm', 'svg', 'sql', 'js', 'ts', 'json', 'xml', 'py', 'css'].includes(ext)) {
    return { type: ext, text: buf.toString('utf8').slice(0, 16000) };
  }
  const err = new Error(`Unsupported file type ".${ext || '?'}". Supported: PDF, DOCX, XLSX, PPTX, ZIP, CSV, TXT, MD, HTML, SVG, SQL, JSON, XML, JS/TS, Python, CSS.`);
  err.unsupported = true;
  throw err;
}

app.post('/api/files/extract', auth, async (req, res) => {
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ error: 'Invalid request payload.' });
  }
  const rawName = typeof req.body.filename === 'string' ? req.body.filename : 'file';
  const filename = (path.basename(rawName).replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_') || 'file').slice(0, 200);
  if (typeof req.body.dataUri !== 'string' || !req.body.dataUri) {
    return res.status(400).json({ error: 'Expected base64 file content (data URI).' });
  }
  if (req.body.dataUri.length > 17 * 1024 * 1024) {
    return res.status(413).json({ error: 'File is too large (max 12 MB).' });
  }
  const m = req.body.dataUri.match(/^data:[^;,]+;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return res.status(400).json({ error: 'Expected base64 file content (data URI).' });
  const buf = Buffer.from(m[1], 'base64');
  if (!buf.length) return res.status(400).json({ error: 'The attached file is empty.' });
  if (buf.length > 12 * 1024 * 1024) return res.status(413).json({ error: 'File is too large (max 12 MB).' });
  try {
    const out = await extractUploadedFile(filename, buf);
    res.json({ filename, size: buf.length, ...out });
  } catch (e) {
    res.status(e.unsupported ? 415 : 422).json({ error: String(e.message || 'Could not read that file.') });
  }
});

const uploadAudio = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
app.post('/api/transcribe', auth, (req, res, next) => {
  // JSON base64 fallback (used when native multipart upload misbehaves)
  if (req.is('application/json')) return next();
  uploadAudio.single('file')(req, res, next);
}, async (req, res) => {
  let audioBuf = null;
  let audioName = 'voice-note.m4a';
  let audioMime = 'audio/m4a';
  if (req.file) {
    audioBuf = req.file.buffer;
    audioName = req.file.originalname || audioName;
    audioMime = req.file.mimetype || audioMime;
  } else if (req.body && typeof req.body.dataUri === 'string') {
    const mm = req.body.dataUri.match(/^data:([^;]+);base64,([\s\S]*)$/);
    if (!mm) return res.status(400).json({ error: 'Expected base64 audio data.' });
    audioBuf = Buffer.from(mm[2], 'base64');
    audioMime = mm[1] || audioMime;
    audioName = String(req.body.filename || audioName);
  }
  if (!audioBuf || !audioBuf.length) return res.status(400).json({ error: 'No audio file received.' });
  if (audioBuf.length > 25 * 1024 * 1024) return res.status(413).json({ error: 'Recording too large (max 25 MB).' });
  if (!checkSpendingGuards(req.user, res)) return;
  if (!OPENAI_KEY) return res.status(503).json({ error: 'Voice transcription is not configured on the server (needs OPENAI_API_KEY).' });
  try {
    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: audioMime }), audioName);
    const primaryModel = process.env.TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe';
    form.append('model', primaryModel);
    let r = await fetch(OPENAI_BASE.replace(/\/$/, '') + '/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_KEY}` },
      body: form,
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok && primaryModel !== 'whisper-1') {
      const form2 = new FormData();
      form2.append('file', new Blob([audioBuf], { type: audioMime }), audioName);
      form2.append('model', 'whisper-1');
      r = await fetch(OPENAI_BASE.replace(/\/$/, '') + '/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${OPENAI_KEY}` },
        body: form2,
        signal: AbortSignal.timeout(120000),
      });
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: (d.error && d.error.message) || `Transcription provider returned HTTP ${r.status}.` });
    res.json({ text: String(d.text || '').trim() });
  } catch (e) {
    res.status(502).json({ error: `Transcription failed: ${e.message}` });
  }
});

// ---- LIX Edu: African curriculum intelligence + teacher resource engines ----
// Curriculum honesty rule: seeded framework/topic records are PROVISIONAL
// until an official syllabus document is ingested and verified. Generated
// resources always carry that status in their QA metadata — never claim
// official alignment without verified supporting material.
db.exec(`
CREATE TABLE IF NOT EXISTS edu_countries (
  name TEXT PRIMARY KEY, framework TEXT, authority TEXT, verification_status TEXT NOT NULL DEFAULT 'unverified'
);
CREATE TABLE IF NOT EXISTS edu_topics (
  id TEXT PRIMARY KEY, country TEXT NOT NULL, level TEXT, grade TEXT, subject TEXT NOT NULL,
  strand TEXT, topic TEXT NOT NULL, subtopic TEXT, objectives TEXT,
  source_document TEXT, version TEXT, authority TEXT, verification_status TEXT NOT NULL DEFAULT 'provisional',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS edu_resources (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, job_id TEXT,
  country TEXT, grade_level TEXT, grade TEXT, subject TEXT, term TEXT,
  verification_status TEXT, qa_warnings TEXT, artifact_ids TEXT, created_at TEXT NOT NULL
);`);
const EDU_COUNTRY_SEED = [
  ['Zimbabwe', 'ZIMSEC / Ministry of Primary and Secondary Education', 'Ministry of Primary and Secondary Education'],
  ['South Africa', 'CAPS', 'Department of Basic Education'],
  ['Zambia', 'Zambia Education Curriculum Framework', 'Ministry of Education'],
  ['Botswana', 'Botswana National Curriculum', 'Ministry of Education and Skills Development'],
  ['Kenya', 'CBC', 'Kenya Institute of Curriculum Development'],
  ['Uganda', 'NCDC Curriculum', 'National Curriculum Development Centre'],
  ['Tanzania', 'TIE Curriculum', 'Tanzania Institute of Education'],
  ['Ghana', 'NaCCA Curriculum', 'National Council for Curriculum and Assessment'],
  ['Nigeria', 'National Curriculum Framework', 'Nigerian Educational Research and Development Council'],
  ['Malawi', 'Malawi National Curriculum', 'Malawi Institute of Education'],
];
for (const [name, framework, authority] of EDU_COUNTRY_SEED) {
  db.prepare('INSERT OR IGNORE INTO edu_countries(name,framework,authority,verification_status) VALUES(?,?,?,?)')
    .run(name, framework, authority, 'unverified');
}
const EDU_TOPIC_SEED = [
  // [level, grade, subject, strand, topic, subtopic, objectives]
  ['Primary', 'Grade 5', 'Mathematics', 'Number Concepts', 'Whole numbers', 'Reading, writing and ordering numbers to 100 000', 'Identify, read, write and compare whole numbers'],
  ['Primary', 'Grade 5', 'Mathematics', 'Number Concepts', 'Place value', 'Units, tens, hundreds, thousands and ten-thousands', 'Explain place value and round numbers'],
  ['Primary', 'Grade 5', 'Mathematics', 'Number Operations', 'Addition', 'Addition of multi-digit numbers', 'Solve addition problems accurately'],
  ['Primary', 'Grade 5', 'Mathematics', 'Number Operations', 'Subtraction', 'Subtraction of multi-digit numbers', 'Apply subtraction methods to real-life problems'],
  ['Primary', 'Grade 5', 'Mathematics', 'Number Operations', 'Multiplication', 'Multiplication by single- and two-digit numbers', 'Multiply whole numbers confidently'],
  ['Primary', 'Grade 5', 'Mathematics', 'Number Operations', 'Division', 'Sharing and grouping', 'Divide whole numbers with remainders'],
  ['Primary', 'Grade 5', 'Mathematics', 'Fractions', 'Fractions', 'Equivalent fractions and comparing fractions', 'Understand and compare fractions'],
  ['Primary', 'Grade 5', 'Mathematics', 'Measurement', 'Length and mass', 'Standard units and conversions', 'Measure and convert units'],
  ['Primary', 'Grade 4', 'Science', 'Materials and Energy', 'The water cycle', 'Evaporation, condensation and precipitation', 'Describe the stages of the water cycle'],
  ['Primary', 'Grade 4', 'Science', 'Living Things', 'Plants', 'Parts of a plant and their functions', 'Identify plant parts and functions'],
];
{
  const existing = db.prepare('SELECT COUNT(*) AS c FROM edu_topics').get();
  if (!existing || existing.c === 0) {
    const ins = db.prepare(`INSERT INTO edu_topics(id,country,level,grade,subject,strand,topic,subtopic,objectives,source_document,version,authority,verification_status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const now = new Date().toISOString();
    EDU_TOPIC_SEED.forEach((r, i) => {
      ins.run(`seed-zim-${i + 1}`, 'Zimbabwe', r[0], r[1], r[2], r[3], r[4], r[5], r[6],
        'LIX provisional topic map — pending official syllabus verification', 'provisional-v1',
        'Ministry of Primary and Secondary Education (unverified)', 'provisional', now);
    });
  }
}
const EDU_LEVELS = ['ECD', 'Primary', 'Secondary'];
const EDU_GRADES_BY_LEVEL = {
  ECD: ['ECD A', 'ECD B'],
  Primary: ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
  Secondary: ['Form 1', 'Form 2', 'Form 3', 'Form 4', 'Form 5', 'Form 6'],
};
const EDU_SUBJECTS = ['Mathematics', 'English Language', 'Shona', 'Ndebele', 'Science', 'Social Studies', 'Heritage Studies', 'Agriculture', 'ICT', 'Physics', 'Chemistry', 'Biology', 'Geography', 'History', 'Business Studies'];

app.get('/api/edu/curricula', auth, (req, res) => {
  const countries = db.prepare('SELECT * FROM edu_countries ORDER BY name').all();
  const country = String(req.query.country || 'Zimbabwe');
  const grade = String(req.query.grade || '');
  const subject = String(req.query.subject || '');
  let topics = [];
  try {
    topics = db.prepare('SELECT * FROM edu_topics WHERE country=? AND (?=\'\' OR grade=?) AND (?=\'\' OR subject=?) ORDER BY grade, topic LIMIT 100')
      .all(country, grade, grade, subject, subject);
  } catch (e) { topics = []; }
  res.json({
    countries,
    levels: EDU_LEVELS,
    gradesByLevel: EDU_GRADES_BY_LEVEL,
    subjects: EDU_SUBJECTS,
    terms: [1, 2, 3],
    topics,
  });
});

function eduTopicsContext(edu) {
  try {
    const rows = db.prepare('SELECT * FROM edu_topics WHERE country=? AND grade=? AND subject=? ORDER BY topic LIMIT 24')
      .all(edu.country || 'Zimbabwe', edu.grade || '', edu.subject || '');
    if (!rows.length) return { text: '(No syllabus topics on file for this selection — content must be marked PROVISIONAL and generic.)', verified: false, rows: [] };
    const verified = rows.some((r) => r.verification_status === 'verified');
    const text = rows.map((r) => `- [${r.verification_status}] ${r.topic}${r.subtopic ? ': ' + r.subtopic : ''} — ${r.objectives || ''}`).join('\n');
    return { text, verified: rows.every((r) => r.verification_status === 'verified'), rows };
  } catch (e) {
    return { text: '(curriculum lookup unavailable)', verified: false, rows: [] };
  }
}

function computeSchemeWeekDates({ term, year, startDate, weeksCount = 12 } = {}) {
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)}`;
  const nthFridayOfMonth = (y, monthIdx, nth) => {
    const d = new Date(Date.UTC(y, monthIdx, 1));
    let count = 0;
    while (d.getUTCMonth() === monthIdx) {
      if (d.getUTCDay() === 5) {
        count++;
        if (count === nth) return d;
      }
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return new Date(Date.UTC(y, monthIdx, 1));
  };

  let firstFriday = null;
  if (startDate) {
    const s = String(startDate).trim();
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (iso) firstFriday = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    else if (dmy) {
      const yy = Number(dmy[3]) < 100 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
      firstFriday = new Date(Date.UTC(yy, Number(dmy[2]) - 1, Number(dmy[1])));
    }
    if (firstFriday && !Number.isNaN(firstFriday.getTime())) {
      const day = firstFriday.getUTCDay();
      const diffToFri = (5 - day + 7) % 7;
      firstFriday.setUTCDate(firstFriday.getUTCDate() + diffToFri);
    } else {
      firstFriday = null;
    }
  }

  const now = new Date();
  const termNum = Number(String(term || '').replace(/\D+/g, '')) || (now.getMonth() >= 10 || now.getMonth() <= 2 ? 1 : now.getMonth() <= 6 ? 2 : 3);
  let targetYear = Number(year) || now.getFullYear();
  if (!year && !firstFriday && termNum === 1 && now.getMonth() >= 10) {
    targetYear = now.getFullYear() + 1;
  }

  if (!firstFriday) {
    if (termNum === 1) firstFriday = nthFridayOfMonth(targetYear, 0, 2); // 2nd Friday of January
    else if (termNum === 2) firstFriday = nthFridayOfMonth(targetYear, 4, 1); // 1st Friday of May
    else firstFriday = nthFridayOfMonth(targetYear, 8, 2); // 2nd Friday of September
  } else {
    targetYear = firstFriday.getUTCFullYear();
  }

  const dates = [];
  for (let i = 0; i < weeksCount; i++) {
    const d = new Date(firstFriday.getTime());
    d.setUTCDate(d.getUTCDate() + i * 7);
    dates.push(fmt(d));
  }
  return { year: targetYear, term: termNum, dates };
}

const EDU_SYSTEMS = {
  scheme: 'You generate a Heritage-Based Curriculum (HBC) teacher Scheme Book as JSON ONLY: {"title":string,"broadAims":[string],"topicsToBeCovered":[string],"sourceOfMatter":[string],"weeks":[{"week":number,"lessons":[{"lessonLabel":string,"topic":string,"content":string,"objectives":string,"competencies":string,"activities":string,"resources":string}]}]}. Produce EXACTLY the requested number of weeks, logically sequenced. Each week should have 2 to 4 lessons (e.g. "L 1", "L 2", "L 3 & 4"). In "objectives" start with "By the end of the lesson learners should be able to:" followed by measurable "- ..." bullets. In "activities" follow the structured format: "ASSUMED KNOWLEDGE ...", "INTRODUCTION ...", "STEP 1 ...", "STEP 2 ...", "STEP 3 ...", "STEP 4 ...", "STEP 5 Individual written work, on-spot remediation and extension work", "CONCLUSION ...". In "resources" cite syllabus page, learner book page, and teaching aids. Original content only.',
  'lesson-plan': 'You generate ONE complete daily lesson plan as JSON ONLY: {"title":string,"previousKnowledge":string,"objectives":[string],"materials":[string],"stages":[{"stage":string,"duration":string,"teacherActivities":string,"learnerActivities":string}],"assessment":string,"conclusion":string,"homework":string,"reflection":string}. Stage durations must sum to the requested lesson duration. Age-appropriate, practical, locally available resources.',
  exam: 'You generate an ORIGINAL practice examination as JSON ONLY: {"title":string,"instructions":[string],"sections":[{"name":string,"questions":[{"text":string,"marks":number,"type":string}]}]}. Question marks MUST sum exactly to the requested total marks. Questions must match the grade level and be unambiguous, with correct answers. This is a practice paper, never an official examination board paper.',
  'marking-guide': 'You generate a marking guide as JSON ONLY: {"guide":[{"question":number,"answer":string,"marks":number,"working":string}]}. Cover EVERY question of the exam supplied, with correct answers, mark allocations that match the paper, working steps for calculations, and acceptable alternatives/partial credit where relevant.',
  revision: 'You generate a revision pack as JSON ONLY: {"title":string,"sections":[{"heading":string,"paragraphs":[string],"bullets":[string],"table":{"headers":[string],"rows":[[string]]}}]}. Include key definitions, worked examples and practice questions WITH answers in the content (answers in a final Answers section).',
  textbook: 'You generate structured textbook content as JSON ONLY: {"title":string,"subtitle":string,"chapters":[{"title":string,"explanation":string,"examples":[string],"activities":[string],"exercises":[string],"summary":string}],"glossary":[{"term":string,"meaning":string}],"answers":[string]}. Age-appropriate language, progressive difficulty, locally relevant African examples (markets, farming, local currencies, transport). Original content only.',
  worksheet: 'You generate a learner worksheet as JSON ONLY: {"title":string,"instructions":[string],"sections":[{"heading":string,"bullets":[string]}]}. Each section is an activity with clear tasks/questions for learners to complete, suitable for printing with answer spaces implied.',
};

function eduSubstance(kind, content) {
  if (!content || typeof content !== 'object') return { ok: false, reason: 'no structured content' };
  if (kind === 'scheme') return Array.isArray(content.weeks) && content.weeks.length >= 2 ? { ok: true } : { ok: false, reason: 'too few teaching weeks' };
  if (kind === 'lesson-plan') return Array.isArray(content.stages) && content.stages.length >= 2 ? { ok: true } : { ok: false, reason: 'lesson stages missing' };
  if (kind === 'exam') return Array.isArray(content.sections) && content.sections.length ? { ok: true } : { ok: false, reason: 'no exam sections' };
  if (kind === 'textbook') return Array.isArray(content.chapters) && content.chapters.length ? { ok: true } : { ok: false, reason: 'no chapters' };
  if (kind === 'revision' || kind === 'worksheet') return Array.isArray(content.sections) && content.sections.length ? { ok: true } : { ok: false, reason: 'no sections' };
  return { ok: true };
}

function eduDocContent(kind, content, edu) {
  const head = `${edu.grade || ''} ${edu.subject || ''}`.trim();
  const sub = [edu.country, edu.level, edu.term ? `Term ${edu.term}` : ''].filter(Boolean).join(' \u00b7 ');
  if (kind === 'scheme') {
    const weeksArr = Array.isArray(content.weeks) ? content.weeks : [];
    const { year: resolvedYear, term: resolvedTerm, dates } = computeSchemeWeekDates({
      term: edu.term,
      year: edu.year,
      startDate: edu.startDate,
      weeksCount: Math.max(weeksArr.length, edu.weeks || 12),
    });
    const schemeTitle = content.title || `${head} — Term ${resolvedTerm} (${resolvedYear}) HBC Scheme Book`.trim();
    const schemeRows = [];
    weeksArr.forEach((w, wi) => {
      const dateStr = dates[wi] || '';
      const weekNum = w.week ?? (wi + 1);
      const lessons = Array.isArray(w.lessons) && w.lessons.length ? w.lessons : [{
        lessonLabel: 'L 1–4',
        topic: w.topic || '',
        content: w.subtopics || '',
        objectives: w.objectives || '',
        competencies: w.competencies || '',
        activities: [w.teacherActivities, w.learnerActivities].filter(Boolean).join('\n'),
        resources: [w.resources, w.assessment].filter(Boolean).join('\n'),
      }];
      lessons.forEach((ls, li) => {
        const weekCell = li === 0
          ? `Week ${weekNum}\n${dateStr}\n${ls.lessonLabel || `L ${li + 1}`}`
          : (ls.lessonLabel || `L ${li + 1}`);
        schemeRows.push([
          weekCell,
          [ls.topic, ls.content].filter(Boolean).join('\n'),
          ls.objectives || '',
          ls.competencies || '',
          ls.activities || '',
          ls.resources || '',
        ]);
      });
    });

    return {
      landscape: true,
      title: schemeTitle,
      subtitle: [edu.country || 'Zimbabwe', edu.level || 'Primary', `Term ${resolvedTerm} ${resolvedYear}`, `${weeksArr.length} Weeks`].filter(Boolean).join(' \u00b7 '),
      sections: [
        { heading: 'Scheme Information', bullets: [
          `School: ${edu.schoolName || '______________________________'}`,
          `Teacher: ${edu.teacherName || '______________________________'}`,
          `Country / Curriculum: ${edu.country || 'Zimbabwe'} (Heritage-Based Curriculum)`,
          `Level / Grade: ${[edu.level, edu.grade].filter(Boolean).join(' \u00b7 ')}`,
          `Learning Area / Subject: ${edu.subject || ''}`,
          `Term & Year: Term ${resolvedTerm}, ${resolvedYear}`,
          `Term Dates: ${dates[0] || ''} to ${dates[weeksArr.length - 1] || ''} (${weeksArr.length} weeks)`,
        ] },
        ...(Array.isArray(content.broadAims) && content.broadAims.length
          ? [{ heading: 'Broad Aims', bullets: content.broadAims.map(String) }]
          : []),
        ...(Array.isArray(content.topicsToBeCovered) && content.topicsToBeCovered.length
          ? [{ heading: 'Topics to be Covered', bullets: content.topicsToBeCovered.map(String) }]
          : []),
        ...(Array.isArray(content.sourceOfMatter) && content.sourceOfMatter.length
          ? [{ heading: 'Source of Matter', bullets: content.sourceOfMatter.map(String) }]
          : []),
        { heading: 'Term Scheme of Work', table: {
          headers: ['Week Ending', 'Topic / Content', 'Objectives', 'Competencies', 'Teaching / Learning Activities', 'Resources / References'],
          colWidths: [10, 18, 19, 12, 27, 14],
          rows: schemeRows,
        } },
        { heading: 'Evaluation and Approval', paragraphs: [
          'General Evaluation: ____________________________________________________________________________',
          'Individual Evaluation: _________________________________________________________________________',
          'Head of Department / TIC Signature: __________________________   Date: ____________________',
        ] },
      ],
    };
  }
  if (kind === 'lesson-plan') {
    return {
      title: content.title || `${head} Lesson Plan`,
      subtitle: sub,
      sections: [
        { heading: 'Lesson Information', bullets: [
          `Subject: ${edu.subject || ''}`,
          `Grade/Form: ${edu.grade || ''}`,
          `Duration: ${edu.durationMinutes ? `${edu.durationMinutes} minutes` : ''}`,
          `Previous knowledge: ${content.previousKnowledge || ''}`,
        ] },
        { heading: 'Learning Objectives', bullets: content.objectives || [] },
        { heading: 'Lesson Stages', table: {
          headers: ['Stage', 'Duration', 'Teacher Activities', 'Learner Activities'],
          rows: (content.stages || []).map((s) => [String(s.stage || ''), String(s.duration || ''), String(s.teacherActivities || ''), String(s.learnerActivities || '')]),
        } },
        { heading: 'Teaching Materials', bullets: content.materials || [] },
        { heading: 'Assessment and Conclusion', paragraphs: [content.assessment || '', content.conclusion || ''].filter(Boolean) },
        { heading: 'Homework', bullets: content.homework ? [String(content.homework)] : [] },
        { heading: 'Teacher Reflection', paragraphs: [content.reflection || 'To be completed after the lesson.'] },
      ],
    };
  }
  if (kind === 'exam') {
    const sections = [{ heading: 'Candidate Information', bullets: [
      'Name: ________________________________________',
      'Class: __________________    Date: __________________',
      `Time allowed: ${edu.durationMinutes ? `${edu.durationMinutes} minutes` : ''}`,
    ] }];
    if ((content.instructions || []).length) sections.push({ heading: 'Instructions', bullets: content.instructions });
    for (const sec of content.sections || []) {
      let qn = 1;
      sections.push({
        heading: sec.name || 'Questions',
        paragraphs: (sec.questions || []).map((q) => `Q${qn++}. ${q.text}  [${Math.max(1, Math.round(Number(q.marks) || 1))} mark${Math.round(Number(q.marks) || 1) === 1 ? '' : 's'}]`),
      });
    }
    return { title: content.title || `${head} Practice Examination`, subtitle: `${sub} \u00b7 Practice paper (AI-generated, not an official examination board paper)`, sections };
  }
  if (kind === 'marking-guide') {
    return {
      title: `${content.title || 'Marking Guide'}`,
      subtitle: `${sub} \u00b7 Marking guide for the practice examination`,
      sections: (content.guide || []).map((g) => ({
        heading: `Question ${g.question} \u2014 ${Math.max(1, Math.round(Number(g.marks) || 1))} mark${Math.round(Number(g.marks) || 1) === 1 ? '' : 's'}`,
        paragraphs: [String(g.answer || ''), g.working ? `Working: ${g.working}` : ''].filter(Boolean),
      })),
    };
  }
  if (kind === 'textbook') {
    const sections = (content.chapters || []).map((ch) => ({
      heading: ch.title || 'Chapter',
      paragraphs: [ch.explanation || '', ...((ch.examples || []).map((e) => `Example: ${e}`))].filter(Boolean),
      bullets: [...(ch.activities || []).map((a) => `Activity: ${a}`), ...(ch.exercises || []).map((e) => `Exercise: ${e}`)],
    }));
    sections.push({ heading: 'Chapter Summaries and Revision', paragraphs: (content.chapters || []).map((ch) => `${ch.title || 'Chapter'}: ${ch.summary || ''}`).filter((x) => x.trim().length > 12) });
    sections.push({ heading: 'Glossary', bullets: (content.glossary || []).map((g) => `${g.term}: ${g.meaning}`) });
    sections.push({ heading: 'Answers', bullets: content.answers || [] });
    return { title: content.title || `${head} Textbook`, subtitle: content.subtitle || sub, sections };
  }
  if (kind === 'worksheet') {
    return {
      title: content.title || `${head} Worksheet`,
      subtitle: sub,
      sections: [
        ...(content.instructions && content.instructions.length ? [{ heading: 'Instructions', bullets: content.instructions }] : []),
        ...(content.sections || []),
        { heading: 'Name: ______________________    Class: __________________', paragraphs: [''] },
      ],
    };
  }
  // revision
  return { title: content.title || `${head} Revision Pack`, subtitle: sub, sections: content.sections || [] };
}

async function storeGenArtifact(userId, jobId, kind, ext, mime, buf, filename) {
  const artId = 'art_' + randomUUID().slice(0, 12);
  const userDir = path.join(GEN_STORAGE_DIR, String(userId));
  fs.mkdirSync(userDir, { recursive: true });
  const storagePath = path.join(userDir, `${artId}_${filename}`);
  fs.writeFileSync(storagePath, buf);
  db.prepare('INSERT INTO artifacts(id,user_id,job_id,filename,format,mime_type,storage_path,file_size,validation_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(artId, userId, jobId, filename, ext, mime, storagePath, buf.length, 'passed', new Date().toISOString());
  return { id: artId, filename, type: kind, format: ext, mime, size: buf.length, validation: 'passed', download_url: `/api/artifacts/${artId}/download` };
}

async function buildDocPair(userId, jobId, kind, docContent, baseSlug) {
  const outs = [];
  const docxBuf = await buildDocx(docContent);
  const v1 = await validateGenBuffer('document', docxBuf);
  if (!v1.ok) throw new Error(`DOCX validation failed (${v1.reason}).`);
  outs.push(await storeGenArtifact(userId, jobId, kind, 'docx', genExtMime('document')[1], docxBuf, `${baseSlug}.docx`));
  const pdfBuf = await buildPdf(docContent);
  const v2 = await validateGenBuffer('pdf', pdfBuf);
  if (!v2.ok) throw new Error(`PDF validation failed (${v2.reason}).`);
  outs.push(await storeGenArtifact(userId, jobId, kind, 'pdf', 'application/pdf', pdfBuf, `${baseSlug}.pdf`));
  return outs;
}

async function runEduResource(req, res, kind, systemKey) {
  const prompt = String(req.body?.prompt || '').trim().slice(0, 4000);
  if (prompt.length < 3) return res.status(400).json({ success: false, error: 'Describe the teaching resource to create.' });
  if (!requireConfiguredKey(res)) return;
  if (!checkSpendingGuards(req.user, res)) return;
  const quota = reserveUsage(req.user, 'chat');
  if (!quota.ok) {
    return res.status(429).set('X-Usage-Limit', '1').json({ success: false, error: 'Daily limit reached. Upgrade your plan for more generations.', limit: quota.limit, planLabel: quota.planLabel });
  }
  const context = String(req.body?.context || '').slice(0, 6000);
  const eduIn = (req.body && req.body.edu && typeof req.body.edu === 'object') ? req.body.edu : {};
  const edu = {
    country: String(eduIn.country || 'Zimbabwe').slice(0, 60),
    level: String(eduIn.level || '').slice(0, 40),
    grade: String(eduIn.grade || '').slice(0, 30),
    subject: String(eduIn.subject || '').slice(0, 60),
    term: eduIn.term ? String(eduIn.term).slice(0, 20) : '',
    year: eduIn.year ? Number(eduIn.year) : undefined,
    startDate: eduIn.startDate ? String(eduIn.startDate).slice(0, 20) : '',
    weeks: Math.max(1, Math.min(30, Number(eduIn.weeks) || 12)),
    durationMinutes: Math.max(10, Math.min(600, Number(eduIn.durationMinutes) || 40)),
    totalMarks: Math.max(5, Math.min(300, Number(eduIn.totalMarks) || 50)),
    schoolName: String(eduIn.schoolName || '').slice(0, 80),
    teacherName: String(eduIn.teacherName || '').slice(0, 80),
  };
  const jobId = 'job_' + randomUUID().slice(0, 12);
  const nowIso = new Date().toISOString();
  db.prepare('INSERT INTO generation_jobs(id,user_id,kind,status,prompt,created_at) VALUES(?,?,?,?,?,?)')
    .run(jobId, req.user.id, 'edu:' + kind, 'processing', prompt.slice(0, 500), nowIso);
  const refund = () => {
    try { db.prepare("UPDATE usage SET count=MAX(0,count-1) WHERE user_id=? AND day=? AND kind='chat'").run(req.user.id, today()); } catch (e) {}
  };
  const topicCtx = eduTopicsContext(edu);
  const warnings = [];
  if (!topicCtx.verified) {
    warnings.push('Provisional curriculum alignment: no verified syllabus on file for this selection — teacher review required before classroom use.');
  }
  const tokCap = (kind === 'textbook' || kind === 'scheme') ? 8192 : 4096;
  const baseUserMsg = `Request: ${prompt}\n\nCurriculum selection: country=${edu.country}, level=${edu.level}, grade=${edu.grade}, subject=${edu.subject}, term=${edu.term}, weeks=${edu.weeks}, durationMinutes=${edu.durationMinutes}, totalMarks=${edu.totalMarks}.\n\nSyllabus topics on file:\n${topicCtx.text}\n\nConversation context:\n${context || '(none)'}`
    + (kind === 'scheme' ? `\nProduce EXACTLY ${edu.weeks} weekly rows.` : '')
    + (kind === 'exam' ? `\nQuestion marks MUST sum to exactly ${edu.totalMarks} in total.` : '');
  try {
    let content;
    try {
      content = await callChatJson(EDU_SYSTEMS[systemKey], baseUserMsg, tokCap);
    } catch (e1) {
      content = await callChatJson(EDU_SYSTEMS[systemKey], baseUserMsg + '\n\nIMPORTANT: Reply with ONLY one valid JSON object. No markdown fences, no commentary.', tokCap);
    }
    let sub = eduSubstance(kind, content);
    let examMarks = null;
    if (kind === 'exam') {
      examMarks = (content.sections || []).reduce((acc, s) => acc + (s.questions || []).reduce((x, q) => x + (Number(q.marks) || 0), 0), 0);
      if (examMarks !== edu.totalMarks) sub = { ok: false, reason: `marks sum ${examMarks} != requested ${edu.totalMarks}` };
    }
    if (!sub.ok) {
      content = await callChatJson(EDU_SYSTEMS[systemKey], baseUserMsg + `\n\nIMPORTANT: The previous attempt was invalid (${sub.reason}). Produce COMPLETE valid content now${kind === 'exam' ? ` with marks summing to exactly ${edu.totalMarks}` : ''}.`, tokCap);
      sub = eduSubstance(kind, content);
      if (kind === 'exam') {
        examMarks = (content.sections || []).reduce((acc, s) => acc + (s.questions || []).reduce((x, q) => x + (Number(q.marks) || 0), 0), 0);
        if (examMarks !== edu.totalMarks) sub = { ok: false, reason: `marks sum ${examMarks} != requested ${edu.totalMarks}` };
      }
      if (!sub.ok) throw new Error(`Generated content failed quality checks (${sub.reason}). Please add more detail to your request.`);
    }
    if (kind === 'exam') warnings.push('Practice examination generated by AI — not an official examination board paper. Verify answers before use.');

    const artifacts = [];
    if (kind === 'exam') {
      const examDoc = eduDocContent('exam', content, edu);
      artifacts.push(...await buildDocPair(req.user.id, jobId, kind, examDoc, genSlug(content.title || `${edu.grade}-${edu.subject}-exam`)));
      const guideContent = await callChatJson(
        EDU_SYSTEMS['marking-guide'],
        `Exam paper JSON:\n${JSON.stringify(content).slice(0, 6000)}\n\nProduce the marking guide covering every question.`,
        tokCap
      );
      const guideDoc = eduDocContent('marking-guide', { ...guideContent, title: `${content.title || 'Examination'} — Marking Guide` }, edu);
      artifacts.push(...await buildDocPair(req.user.id, jobId, 'marking-guide', guideDoc, `${genSlug(content.title || 'exam')}-marking-guide`));
    } else {
      const docContent = eduDocContent(kind, content, edu);
      artifacts.push(...await buildDocPair(req.user.id, jobId, kind, docContent, genSlug(content.title || `${edu.grade}-${edu.subject}-${kind}`)));
    }

    db.prepare('UPDATE generation_jobs SET status=?, completed_at=? WHERE id=?').run('completed', new Date().toISOString(), jobId);
    const eduResId = 'edu_' + randomUUID().slice(0, 12);
    try {
      db.prepare('INSERT INTO edu_resources(id,user_id,kind,job_id,country,grade_level,grade,subject,term,verification_status,qa_warnings,artifact_ids,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(eduResId, req.user.id, kind, jobId, edu.country, edu.level, edu.grade, edu.subject, edu.term,
          topicCtx.verified ? 'verified' : 'provisional', JSON.stringify(warnings), JSON.stringify(artifacts.map((a) => a.id)), nowIso);
    } catch (e) { /* resource log is best-effort */ }

    res.json({
      success: true,
      job_id: jobId,
      status: 'completed',
      message: 'Your teaching resource is ready.',
      artifacts,
      qa: {
        country: edu.country,
        level: edu.level,
        grade: edu.grade,
        subject: edu.subject,
        term: edu.term,
        verificationStatus: topicCtx.verified ? 'verified' : 'provisional',
        topicsOnFile: topicCtx.rows.length,
        warnings,
        ...(kind === 'exam' ? { totalMarks: examMarks } : {}),
        ...(kind === 'scheme' ? { weeks: (content.weeks || []).length } : {}),
      },
    });
  } catch (e) {
    refund();
    try { db.prepare('UPDATE generation_jobs SET status=?, error_message=? WHERE id=?').run('failed', String(e.message || 'generation failed').slice(0, 300), jobId); } catch (_) {}
    res.status(502).json({ success: false, job_id: jobId, status: 'failed', error: String(e.message || 'Resource generation failed.') });
  }
}

app.post('/api/edu/schemes', auth, (req, res) => runEduResource(req, res, 'scheme', 'scheme'));
app.post('/api/edu/lesson-plans', auth, (req, res) => runEduResource(req, res, 'lesson-plan', 'lesson-plan'));
app.post('/api/edu/exams', auth, (req, res) => runEduResource(req, res, 'exam', 'exam'));
app.post('/api/edu/revision-packs', auth, (req, res) => runEduResource(req, res, 'revision', 'revision'));
app.post('/api/edu/textbooks', auth, (req, res) => runEduResource(req, res, 'textbook', 'textbook'));
app.post('/api/edu/worksheets', auth, (req, res) => runEduResource(req, res, 'worksheet', 'worksheet'));

app.post('/api/auth/register', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 8) return res.status(400).json({ error: 'Enter a name, valid email and password of at least 8 characters.' });
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users(name,email,password_hash,plan) VALUES(?,?,?,'free')").run(name,email,hash);
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
    const token = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 30 * 86400000).toISOString();
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token),user.id,expires);
    res.status(201).json({ token, user: safeUser(user), usage: usagePayload(user) });
  } catch (e) {
    if (String(e.code).includes('SQLITE_CONSTRAINT_UNIQUE')) return res.status(409).json({ error: 'An account with this email already exists.' });
    console.error('[register]', e.message); res.status(500).json({ error: 'Could not create account.' });
  }
});
app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!user || !(await bcrypt.compare(password,user.password_hash))) return res.status(401).json({ error: 'Incorrect email or password.' });
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token),user.id,expires);
  res.json({ token, user: safeUser(user), usage: usagePayload(user) });
});
app.get('/api/auth/me', auth, (req,res) => res.json({ user: safeUser(req.user), usage: usagePayload(req.user) }));
app.post('/api/auth/logout', auth, (req,res) => { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(req.get('X-Auth-Token'))); res.json({ ok:true }); });
// Third-party OAuth connectors. Register each provider's OAuth application in its developer console,
// then configure its client ID/secret and callback URL in the backend environment.
const CONNECTOR_CATALOG = [
  { id:'figma', name:'Figma', icon:'color-palette', env:'FIGMA', authUrl:'https://www.figma.com/oauth', tokenUrl:'https://api.figma.com/v1/oauth/token', scopes:'file_read' },
  { id:'canva', name:'Canva', icon:'brush', env:'CANVA', authUrl:'https://www.canva.com/api/oauth/authorize', tokenUrl:'https://api.canva.com/rest/v1/oauth/token', scopes:'design:content:read design:content:write design:meta:read' },
  { id:'google-drive', name:'Google Drive', icon:'logo-google', env:'GOOGLE', authUrl:'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl:'https://oauth2.googleapis.com/token', scopes:'openid email https://www.googleapis.com/auth/drive.readonly' },
  { id:'github', name:'GitHub', icon:'logo-github', env:'GITHUB', authUrl:'https://github.com/login/oauth/authorize', tokenUrl:'https://github.com/login/oauth/access_token', scopes:'repo read:user' },
  { id:'notion', name:'Notion', icon:'document-text', env:'NOTION', authUrl:'https://api.notion.com/v1/oauth/authorize', tokenUrl:'https://api.notion.com/v1/oauth/token', scopes:'' },
  { id:'slack', name:'Slack', icon:'chatbubbles', env:'SLACK', authUrl:'https://slack.com/oauth/v2/authorize', tokenUrl:'https://slack.com/api/oauth.v2.access', scopes:'channels:read chat:write users:read' },
  { id:'microsoft', name:'Microsoft 365', icon:'logo-microsoft', env:'MICROSOFT', authUrl:'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl:'https://login.microsoftonline.com/common/oauth2/v2.0/token', scopes:'openid profile offline_access Files.Read' },
  { id:'linear', name:'Linear', icon:'git-branch', env:'LINEAR', authUrl:'https://linear.app/oauth/authorize', tokenUrl:'https://api.linear.app/oauth/token', scopes:'read write' },
  { id:'dropbox', name:'Dropbox', icon:'cloud', env:'DROPBOX', authUrl:'https://www.dropbox.com/oauth2/authorize', tokenUrl:'https://api.dropbox.com/oauth2/token', scopes:'files.metadata.read files.content.read' },
  { id:'asana', name:'Asana', icon:'checkmark-done', env:'ASANA', authUrl:'https://app.asana.com/-/oauth_authorize', tokenUrl:'https://app.asana.com/-/oauth_token', scopes:'default' },
];
const connectorKey = () => {
  const raw = process.env.CONNECTOR_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error('Set CONNECTOR_ENCRYPTION_KEY to a random 32-byte hex value.');
  return Buffer.from(raw, 'hex');
};
function encryptConnectorTokens(value) {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', connectorKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
}
function connectorConfig(c) {
  const prefix = c.env;
  const clientId = process.env[`${prefix}_CLIENT_ID`];
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
  const redirectUri = process.env.CONNECTOR_REDIRECT_URI || `${process.env.PUBLIC_BASE_URL || ''}/api/connectors/oauth/callback`;
  return { clientId, clientSecret, redirectUri, configured: !!(clientId && clientSecret && process.env.PUBLIC_BASE_URL && process.env.CONNECTOR_ENCRYPTION_KEY) };
}
app.get('/api/connectors', auth, (req,res) => {
  const rows = db.prepare('SELECT provider FROM user_connectors WHERE user_id=?').all(req.user.id);
  const connected = new Set(rows.map(r => r.provider));
  const custom = db.prepare('SELECT provider,display_name,server_url FROM user_connectors WHERE user_id=? AND provider LIKE \'custom:%\'').all(req.user.id);
  res.json({ connectors: [
    ...CONNECTOR_CATALOG.map(c => ({ ...c, configured: connectorConfig(c).configured, connected: connected.has(c.id), type:'oauth' })),
    ...custom.map(c => ({ id:c.provider, name:c.display_name, type: c.server_url ? 'custom' : 'credentials', connected:true, configured:true, serverUrl:c.server_url || undefined }))
  ] });
});
app.post('/api/connectors/:provider/connect', auth, (req,res) => {
  const c = CONNECTOR_CATALOG.find(x => x.id === req.params.provider);
  if (!c) return res.status(404).json({ error:'Unknown connector.' });
  const cfg = connectorConfig(c);
  if (!cfg.configured) return res.status(503).json({ error:`${c.name} is not configured yet. Add ${c.env}_CLIENT_ID, ${c.env}_CLIENT_SECRET, PUBLIC_BASE_URL and CONNECTOR_ENCRYPTION_KEY to the backend.` });
  const state = randomBytes(24).toString('hex');
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  db.prepare('INSERT INTO connector_oauth_states(state,user_id,provider,code_verifier,expires_at) VALUES(?,?,?,?,?)').run(state,req.user.id,c.id,codeVerifier,new Date(Date.now()+10*60*1000).toISOString());
  const url = new URL(c.authUrl);
  url.searchParams.set('client_id',cfg.clientId); url.searchParams.set('redirect_uri',cfg.redirectUri);
  url.searchParams.set('response_type','code'); url.searchParams.set('state',state);
  url.searchParams.set('code_challenge',codeChallenge); url.searchParams.set('code_challenge_method','S256');
  if (c.scopes) url.searchParams.set('scope',c.scopes);
  if (c.id === 'google-drive') { url.searchParams.set('access_type','offline'); url.searchParams.set('prompt','consent'); }
  if (c.id === 'notion') url.searchParams.set('owner','user');
  res.json({ authorizeUrl:url.toString() });
});
app.get('/api/connectors/oauth/callback', async (req,res) => {
  const { code,state,error } = req.query;
  const pending = db.prepare('SELECT * FROM connector_oauth_states WHERE state=? AND expires_at>?').get(String(state||''),new Date().toISOString());
  if (!pending) return res.status(400).send('This connection request expired. Return to LIX and try again.');
  db.prepare('DELETE FROM connector_oauth_states WHERE state=?').run(pending.state);
  if (error || !code) return res.redirect('lix://connector-auth?status=cancelled');
  const c = CONNECTOR_CATALOG.find(x => x.id === pending.provider); const cfg = connectorConfig(c);
  try {
    const body = new URLSearchParams({ grant_type:'authorization_code', code:String(code), redirect_uri:cfg.redirectUri, client_id:cfg.clientId, client_secret:cfg.clientSecret, code_verifier:pending.code_verifier || '' });
    const tokenResponse = await fetch(c.tokenUrl,{ method:'POST', headers:{ 'Content-Type':'application/x-www-form-urlencoded', Accept:'application/json', ...(c.id==='github'?{'User-Agent':'LIX-AI'}:{}) }, body, signal:AbortSignal.timeout(20000) });
    const raw = await tokenResponse.json();
    if (!tokenResponse.ok || raw.error || !raw.access_token) throw new Error(raw.error_description || raw.error || 'Token exchange failed.');
    const encrypted = encryptConnectorTokens(raw);
    db.prepare(`INSERT INTO user_connectors(user_id,provider,display_name,encrypted_tokens) VALUES(?,?,?,?) ON CONFLICT(user_id,provider) DO UPDATE SET encrypted_tokens=excluded.encrypted_tokens,display_name=excluded.display_name`).run(pending.user_id,c.id,c.name,encrypted);
    res.redirect('lix://connector-auth?status=success');
  } catch (e) { console.error('[connector oauth]',c.id,e.message); res.redirect('lix://connector-auth?status=error'); }
});
app.delete('/api/connectors/:provider', auth, (req,res) => {
  const id = String(req.params.provider);
  db.prepare('DELETE FROM user_connectors WHERE user_id=? AND provider=?').run(req.user.id,id);
  res.json({ ok:true });
});
app.post('/api/connectors/:provider/credentials', auth, (req, res) => {
  const provider = String(req.params.provider || '').trim().toLowerCase().replace(/[^a-z0-9:_-]/g, '').slice(0, 64);
  if (!provider) return res.status(400).json({ error: 'Invalid connector provider.' });
  const displayName = String(req.body?.displayName || provider).trim().slice(0, 80);
  const account = String(req.body?.account || '').trim().slice(0, 160);
  const secret = String(req.body?.secret || '').trim().slice(0, 512);
  if (!account || secret.length < 4) {
    return res.status(400).json({ error: 'Enter your account email/username and a valid access token, API key, or app password.' });
  }
  const hasEncKey = /^[0-9a-f]{64}$/i.test(process.env.CONNECTOR_ENCRYPTION_KEY || '');
  if (!hasEncKey) {
    return res.status(503).json({
      error: 'Secure credential storage requires CONNECTOR_ENCRYPTION_KEY (64 hex chars) in backend/.env. Restart the backend after adding it.',
    });
  }
  const payload = { method: 'credentials', account, secret, linkedAt: new Date().toISOString() };
  const encrypted = encryptConnectorTokens(payload);
  db.prepare(`
    INSERT INTO user_connectors(user_id, provider, display_name, encrypted_tokens)
    VALUES(?,?,?,?)
    ON CONFLICT(user_id, provider) DO UPDATE SET display_name=excluded.display_name, encrypted_tokens=excluded.encrypted_tokens
  `).run(req.user.id, provider, displayName, encrypted);
  res.json({ ok: true, provider, displayName, account, connected: true });
});
app.post('/api/connectors/custom', auth, (req,res) => {
  const name = String(req.body?.name||'').trim().slice(0,80); const url = String(req.body?.url||'').trim();
  let parsed; try { parsed = new URL(url); } catch {}
  if (name.length < 2 || !parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) return res.status(400).json({ error:'Enter a name and a valid HTTPS server URL.' });
  const id = `custom:${createHash('sha256').update(url).digest('hex').slice(0,24)}`;
  db.prepare('INSERT INTO user_connectors(user_id,provider,display_name,server_url) VALUES(?,?,?,?) ON CONFLICT(user_id,provider) DO UPDATE SET display_name=excluded.display_name,server_url=excluded.server_url').run(req.user.id,id,name,url);
  res.status(201).json({ ok:true,id });
});


// ---------- Paynow Zimbabwe upgrade packages ----------
// Paid status is only ever taken from a hash-verified message that Paynow itself sent
// (webhook, then confirmed by polling Paynow) — never from the app or an unsigned request.
const PAYNOW_INTEGRATION_ID = String(process.env.PAYNOW_INTEGRATION_ID || '').trim();
const PAYNOW_INTEGRATION_KEY = String(process.env.PAYNOW_INTEGRATION_KEY || '').trim();
const PAYNOW_RETURN_URL = process.env.PAYNOW_RETURN_URL || `http://localhost:${PORT}/api/payments/paynow/return`;
const PAYNOW_RESULT_URL = process.env.PAYNOW_RESULT_URL || `http://localhost:${PORT}/api/payments/paynow/webhook`;
const PAYNOW_PLAN_DAYS = Number(process.env.PAYNOW_PLAN_DAYS || 30);
const paynowReady = () => !!PAYNOW_INTEGRATION_ID && !!PAYNOW_INTEGRATION_KEY && !/^your_/i.test(PAYNOW_INTEGRATION_ID) && !/^your_/i.test(PAYNOW_INTEGRATION_KEY);
const PAID_STATUSES = new Set(['paid', 'awaiting delivery', 'delivered']);
const FAILED_STATUSES = new Set(['cancelled', 'refunded', 'disputed', 'error', 'amount mismatch']);
const MOBILE_METHODS = ['ecocash', 'onemoney', 'innbucks'];
const WEB_METHODS = ['card', 'zimswitch'];
// Older app builds send creator/studio; they map onto the catalog tiers and are charged the catalog price.
const LEGACY_PLAN_IDS = { creator: 'pro', studio: 'premium' };
const PLAN_RANK = { free: 0, starter: 1, pro: 2, creator: 2, premium: 3, studio: 3 };
const isGuestEmail = (email) => /@(blubrands|6minds)\.local$/i.test(String(email || ''));
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// SHA-512 over the raw values in message order + Integration Key, upper-case hex (Paynow "Generating Hash").
function paynowHash(values, integrationKey) {
  const str = values.map(v => String(v ?? '')).join('') + integrationKey;
  return createHash('sha512').update(str, 'utf8').digest('hex').toUpperCase();
}
// "a=1&b=x%20y" -> [['a','1'],['b','x y']] — order is kept because the hash depends on it.
function parsePaynowPairs(text) {
  const dec = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); } };
  const pairs = [];
  for (const part of String(text || '').trim().split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    pairs.push([dec(i < 0 ? part : part.slice(0, i)).toLowerCase(), i < 0 ? '' : dec(part.slice(i + 1))]);
  }
  return pairs;
}
function paynowHashValid(pairs) {
  const given = pairs.find(([k]) => k === 'hash');
  if (!given || !PAYNOW_INTEGRATION_KEY) return false;
  const expected = Buffer.from(paynowHash(pairs.filter(([k]) => k !== 'hash').map(([, v]) => v), PAYNOW_INTEGRATION_KEY));
  const actual = Buffer.from(String(given[1]).toUpperCase());
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
function assertPaynowUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error('Invalid Paynow URL.'); }
  if (u.protocol !== 'https:' || !(u.hostname === 'paynow.co.zw' || u.hostname.endsWith('.paynow.co.zw'))) throw new Error('Refusing to call a non-Paynow URL.');
  return u.toString();
}
// Current status straight from Paynow: an empty POST to the poll URL, reply hash-verified.
async function paynowPoll(pollUrl) {
  const r = await fetch(assertPaynowUrl(pollUrl), { method: 'POST', signal: AbortSignal.timeout(20000) });
  const pairs = parsePaynowPairs(await r.text());
  const m = Object.fromEntries(pairs);
  if (!pairs.length || String(m.status || '').toLowerCase() === 'error') throw new Error(`Paynow status check failed${m.error ? ': ' + m.error : ''}`);
  if (!paynowHashValid(pairs)) throw new Error('Paynow status failed the security check.');
  return m; // { reference, paynowreference, amount, status, pollurl, hash }
}
function normalizeZwPhone(raw) {
  let p = String(raw || '').replace(/[\s\-()]/g, '');
  if (p.startsWith('+263')) p = '0' + p.slice(4); else if (p.startsWith('263')) p = '0' + p.slice(3);
  return /^07\d{8}$/.test(p) ? p : null;
}
const orderState = (o) => (o.applied ? 'paid' : FAILED_STATUSES.has(String(o.status).toLowerCase()) ? 'failed' : 'pending');

// Idempotent: records Paynow's status and, the first time a verified "paid" arrives, activates / extends the plan.
const settlePaynowOrder = db.transaction((reference, statusText, paynowRef, amountText) => {
  const order = db.prepare('SELECT * FROM paynow_orders WHERE reference=?').get(reference);
  if (!order) return null;
  let status = String(statusText || order.status).toLowerCase();
  const paid = PAID_STATUSES.has(status);
  if (paid && !order.applied && amountText != null && Math.abs(Number(amountText) - Number(order.amount_usd)) > 0.001) {
    console.error(`[paynow] amount mismatch on ${reference}: expected ${order.amount_usd}, Paynow says ${amountText}`);
    status = 'amount mismatch';
  }
  db.prepare('UPDATE paynow_orders SET status=?, paynow_reference=COALESCE(?,paynow_reference), updated_at=CURRENT_TIMESTAMP WHERE reference=?').run(status, paynowRef || null, reference);
  if (!PAID_STATUSES.has(status) || order.applied) return db.prepare('SELECT * FROM paynow_orders WHERE reference=?').get(reference);
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(order.user_id);
  const target = LEGACY_PLAN_IDS[order.plan] || order.plan;
  if (user && PLAN_LIMITS[target]) {
    const current = effectivePlan(user);
    if (current !== 'free' && current !== target && (PLAN_RANK[current] || 0) > (PLAN_RANK[target] || 0)) {
      console.error(`[paynow] ${reference} is paid but the user already has a higher active plan (${current}); needs manual review.`);
    } else {
      const now = Date.now();
      const stillActive = current === target && user.plan_expires_at && Date.parse(user.plan_expires_at) > now;
      const from = stillActive ? Date.parse(user.plan_expires_at) : now; // renewing the same plan adds time on top
      db.prepare('UPDATE users SET plan=?, plan_expires_at=? WHERE id=?').run(target, new Date(from + PAYNOW_PLAN_DAYS * 86400000).toISOString(), user.id);
      db.prepare('UPDATE paynow_orders SET applied=1 WHERE reference=?').run(reference);
    }
  }
  return db.prepare('SELECT * FROM paynow_orders WHERE reference=?').get(reference);
});

const paynowInitiateLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false });

app.get('/api/plans', (_req, res) => {
  res.json({
    plans: PLAN_CATALOG.map(pl => { const { video, ...limits } = PLAN_LIMITS[pl.id] || {}; return { ...pl, limits }; }),
    paynowConfigured: paynowReady(),
    planDays: PAYNOW_PLAN_DAYS,
    methods: [...MOBILE_METHODS, ...WEB_METHODS],
  });
});

app.post('/api/payments/paynow/initiate', auth, paynowInitiateLimiter, async (req, res) => {
  const rawPlan = String(req.body?.plan || '').toLowerCase();
  const planId = LEGACY_PLAN_IDS[rawPlan] || rawPlan;
  const method = String(req.body?.method || 'ecocash').toLowerCase();
  const pkg = PLAN_CATALOG.find(p => p.id === planId && p.priceUsd > 0);
  if (!pkg) return res.status(400).json({ error: 'Select a valid paid package.' });
  if (![...MOBILE_METHODS, ...WEB_METHODS].includes(method)) return res.status(400).json({ error: 'Unsupported payment method.' });
  const isMobileMoney = MOBILE_METHODS.includes(method);
  let phone = null;
  if (isMobileMoney) {
    phone = normalizeZwPhone(req.body?.phone);
    if (!phone) return res.status(400).json({ error: 'Enter a valid Zimbabwe mobile number (e.g. 0771234567).' });
  }
  if (isGuestEmail(req.user.email)) {
    return res.status(400).json({ code: 'ACCOUNT_REQUIRED', error: 'Create a free account first, so the plan you pay for is saved to your email and never lost.' });
  }
  const current = effectivePlan(req.user);
  if (current !== 'free' && current !== pkg.id && (PLAN_RANK[current] || 0) >= (PLAN_RANK[pkg.id] || 0)) {
    return res.status(400).json({ error: `You already have an active ${PLAN_LABELS[current] || current} plan.` });
  }
  if (!paynowReady()) {
    return res.status(503).json({ error: 'Checkout is not configured on the server yet.', paynowConfigured: false });
  }
  const reference = `6M-${pkg.id.toUpperCase()}-${Date.now()}-${randomBytes(3).toString('hex').toUpperCase()}`;
  try {
    // One ordered list: the hash is computed over these values in this order, and they are posted in the same order.
    const pairs = [
      ['id', PAYNOW_INTEGRATION_ID],
      ['reference', reference],
      ['amount', pkg.priceUsd.toFixed(2)],
      ['additionalinfo', `SixMinds ${pkg.name} - ${PAYNOW_PLAN_DAYS} days`],
      ['returnurl', PAYNOW_RETURN_URL],
      ['resulturl', PAYNOW_RESULT_URL],
      // While the Paynow integration is in test mode, Paynow only accepts the merchant's own email here.
      ['authemail', process.env.PAYNOW_AUTH_EMAIL || req.user.email],
    ];
    if (isMobileMoney) pairs.push(['phone', phone], ['method', method]);
    pairs.push(['status', 'Message']);
    pairs.push(['hash', paynowHash(pairs.map(([, v]) => v), PAYNOW_INTEGRATION_KEY)]);
    const r = await fetch(
      isMobileMoney ? 'https://www.paynow.co.zw/interface/remotetransaction' : 'https://www.paynow.co.zw/interface/initiatetransaction',
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(pairs), signal: AbortSignal.timeout(25000) },
    );
    const replyPairs = parsePaynowPairs(await r.text());
    const parsed = Object.fromEntries(replyPairs);
    if (String(parsed.status || '').toLowerCase() !== 'ok') {
      console.error('[paynow initiate]', reference, parsed.error || 'no error text');
      return res.status(400).json({ error: 'Could not start checkout right now. Please check your details and try again.', ...(process.env.PAYNOW_DEBUG === '1' ? { detail: parsed.error } : {}) });
    }
    if (!paynowHashValid(replyPairs) || !parsed.pollurl) {
      console.error('[paynow initiate]', reference, 'reply failed the security check');
      return res.status(502).json({ error: 'Payment service returned an unexpected response. Please try again.' });
    }
    const pollUrl = assertPaynowUrl(parsed.pollurl);
    db.prepare(`INSERT INTO paynow_orders(reference,user_id,plan,amount_usd,method,phone,email,poll_url,redirect_url,paynow_reference,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,'pending')`).run(reference, req.user.id, pkg.id, pkg.priceUsd, method, phone, req.user.email, pollUrl, parsed.browserurl || null, parsed.paynowreference || null);
    res.status(201).json({
      reference,
      plan: pkg.id,
      planLabel: pkg.name,
      amountUsd: pkg.priceUsd,
      method,
      status: 'pending',
      redirectUrl: parsed.browserurl || null,
      instructions: parsed.instructions || (isMobileMoney ? `Check ${phone} and enter your PIN to approve $${pkg.priceUsd.toFixed(2)}.` : 'Complete your payment in the browser, then come back to SixMinds.'),
      innbucks: method === 'innbucks' && parsed.authorizationcode
        ? { code: parsed.authorizationcode, expires: parsed.authorizationexpires || null, deepLink: `com.innbucks.customer://purchase?paymentToken=${encodeURIComponent(parsed.authorizationcode)}` }
        : null,
    });
  } catch (e) {
    console.error('[paynow initiate]', e.message);
    res.status(502).json({ error: 'Could not reach the payment service right now. Please try again.' });
  }
});

// Paynow -> us. Unsigned or wrongly-signed requests are rejected; a good signature only triggers a status
// check against Paynow itself (recommended by Paynow) before anything is activated.
app.post('/api/payments/paynow/webhook', express.urlencoded({ extended: false }), async (req, res) => {
  const pairs = Object.entries(req.body || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? String(v[0]) : String(v)]);
  if (!paynowReady() || !paynowHashValid(pairs)) return res.status(401).send('Invalid hash');
  const m = Object.fromEntries(pairs);
  const order = db.prepare('SELECT * FROM paynow_orders WHERE reference=?').get(String(m.reference || ''));
  if (!order) return res.status(404).send('Order not found');
  try {
    const confirmed = await paynowPoll(order.poll_url || m.pollurl);
    settlePaynowOrder(order.reference, confirmed.status, confirmed.paynowreference, confirmed.amount);
  } catch (e) {
    console.error('[paynow webhook]', order.reference, e.message);
    return res.status(502).send('Retry'); // Paynow resends a failed notification up to 10 times
  }
  res.send('OK');
});

// The app calls this while the customer approves the payment. Paynow is asked at most every ~3.5s per order.
app.get('/api/payments/paynow/status/:reference', auth, async (req, res) => {
  const order = db.prepare('SELECT * FROM paynow_orders WHERE reference=? AND user_id=?').get(String(req.params.reference), req.user.id);
  if (!order) return res.status(404).json({ error: 'Payment order not found.' });
  if (!order.applied && orderState(order) === 'pending' && order.poll_url && Date.now() - Number(order.last_polled_at || 0) > 3500) {
    db.prepare('UPDATE paynow_orders SET last_polled_at=? WHERE reference=?').run(Date.now(), order.reference);
    try {
      const m = await paynowPoll(order.poll_url);
      settlePaynowOrder(order.reference, m.status, m.paynowreference, m.amount);
    } catch (e) { console.error('[paynow poll]', order.reference, e.message); }
  }
  const fresh = db.prepare('SELECT * FROM paynow_orders WHERE reference=?').get(order.reference);
  const freshUser = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  const planId = LEGACY_PLAN_IDS[fresh.plan] || fresh.plan;
  res.json({
    reference: fresh.reference,
    status: fresh.applied ? 'paid' : fresh.status, // raw Paynow status (lower-case); 'paid' once the plan is active
    state: orderState(fresh),                      // paid | pending | failed
    paid: !!fresh.applied,
    plan: planId,
    planLabel: PLAN_LABELS[planId] || planId,
    amountUsd: fresh.amount_usd,
    user: safeUser(freshUser),
    usage: usagePayload(freshUser),
  });
});

app.get('/api/payments/history', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT reference, plan, amount_usd, method, status, applied, created_at, updated_at
    FROM paynow_orders
    WHERE user_id=?
    ORDER BY created_at DESC
    LIMIT 50
  `).all(req.user.id);
  const history = rows.map((r) => {
    const planId = LEGACY_PLAN_IDS[r.plan] || r.plan;
    return {
      reference: r.reference,
      plan: planId,
      planLabel: PLAN_LABELS[planId] || planId,
      amountUsd: Number(r.amount_usd || 0),
      method: r.method,
      status: r.applied ? 'paid' : r.status,
      state: orderState(r),
      paid: !!r.applied,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
  res.json({ history });
});

// Where Paynow sends the customer's browser after card checkout.
app.get('/api/payments/paynow/return', (req, res) => {
  const ref = escapeHtml(String(req.query.ref || '').slice(0, 80));
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SixMinds payment</title></head>
<body style="margin:0;background:#000;color:#fff;font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px">
<div><h1 style="font-size:22px;margin:0 0 12px">Thanks - we're confirming your payment</h1>
<p style="color:#bbb;line-height:1.5;margin:0 0 24px">Go back to the SixMinds app. Your plan switches on as soon as Paynow confirms the payment, usually within a minute.</p>
<a href="sixminds://paynow-return?ref=${ref}" style="display:inline-block;background:#fff;color:#000;border-radius:999px;padding:14px 26px;font-weight:700;text-decoration:none">Open SixMinds</a></div></body></html>`);
});


// ---------- Synced User Preferences (all Settings rows) ----------
app.get('/api/preferences', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM user_preferences WHERE user_id=?').get(req.user.id);
  if (!row) return res.json({ preferences: null });
  res.json({
    preferences: {
      themePref: row.theme_pref,
      notificationsEnabled: !!row.notifications_enabled,
      customPersona: row.custom_persona,
      avatarColor: row.avatar_color,
      avatarUri: row.avatar_uri || null,
      defaultTaskMode: row.default_task_mode,
      autoSpeakReplies: !!row.auto_speak_replies,
      speechRate: row.speech_rate,
      mediaAspect: row.media_aspect,
    },
  });
});

app.put('/api/preferences', auth, (req, res) => {
  const b = req.body || {};
  const existing = db.prepare('SELECT * FROM user_preferences WHERE user_id=?').get(req.user.id);
  const next = {
    theme_pref: String(b.themePref ?? existing?.theme_pref ?? 'Midnight Blue').slice(0, 40),
    notifications_enabled: (b.notificationsEnabled ?? (existing ? !!existing.notifications_enabled : true)) ? 1 : 0,
    custom_persona: String(b.customPersona ?? existing?.custom_persona ?? '').slice(0, 2000),
    avatar_color: String(b.avatarColor ?? existing?.avatar_color ?? '#1f3b8f').slice(0, 20),
    avatar_uri: b.avatarUri !== undefined ? (b.avatarUri ? String(b.avatarUri).slice(0, 2800000) : null) : (existing?.avatar_uri || null),
    default_task_mode: String(b.defaultTaskMode ?? existing?.default_task_mode ?? 'ideas').slice(0, 20),
    auto_speak_replies: (b.autoSpeakReplies ?? (existing ? !!existing.auto_speak_replies : false)) ? 1 : 0,
    speech_rate: Math.max(0.5, Math.min(2.0, Number(b.speechRate ?? existing?.speech_rate ?? 1.0))),
    media_aspect: String(b.mediaAspect ?? existing?.media_aspect ?? 'Square (1:1)').slice(0, 40),
  };
  db.prepare(`INSERT INTO user_preferences(user_id,theme_pref,notifications_enabled,custom_persona,avatar_color,avatar_uri,default_task_mode,auto_speak_replies,speech_rate,media_aspect,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET
      theme_pref=excluded.theme_pref,
      notifications_enabled=excluded.notifications_enabled,
      custom_persona=excluded.custom_persona,
      avatar_color=excluded.avatar_color,
      avatar_uri=excluded.avatar_uri,
      default_task_mode=excluded.default_task_mode,
      auto_speak_replies=excluded.auto_speak_replies,
      speech_rate=excluded.speech_rate,
      media_aspect=excluded.media_aspect,
      updated_at=CURRENT_TIMESTAMP`).run(
    req.user.id, next.theme_pref, next.notifications_enabled, next.custom_persona,
    next.avatar_color, next.avatar_uri, next.default_task_mode, next.auto_speak_replies,
    next.speech_rate, next.media_aspect
  );
  res.json({ ok: true, preferences: {
    themePref: next.theme_pref,
    notificationsEnabled: !!next.notifications_enabled,
    customPersona: next.custom_persona,
    avatarColor: next.avatar_color,
    avatarUri: next.avatar_uri,
    defaultTaskMode: next.default_task_mode,
    autoSpeakReplies: !!next.auto_speak_replies,
    speechRate: next.speech_rate,
    mediaAspect: next.media_aspect,
  }});
});

// Storage limits per plan (bytes): Free Starter = 2 GB, Creator = 20 GB, Studio = 100 GB
const STORAGE_LIMITS_BYTES = {
  free: 2 * 1024 * 1024 * 1024,
  starter: 2 * 1024 * 1024 * 1024,
  pro: 20 * 1024 * 1024 * 1024,
  creator: 20 * 1024 * 1024 * 1024,
  premium: 100 * 1024 * 1024 * 1024,
  studio: 100 * 1024 * 1024 * 1024,
};

function getStorageLimitBytes(plan) {
  return STORAGE_LIMITS_BYTES[String(plan || 'free').toLowerCase()] || STORAGE_LIMITS_BYTES.free;
}

function getUserStorageStats(userId, plan) {
  const convRow = db.prepare('SELECT COALESCE(SUM(LENGTH(CAST(messages_json AS BLOB)) + LENGTH(CAST(title AS BLOB))), 0) AS bytes, COUNT(*) AS cnt FROM conversations WHERE user_id=?').get(userId);
  const nbRow = db.prepare('SELECT COALESCE(SUM(LENGTH(CAST(sources_json AS BLOB)) + LENGTH(CAST(instructions AS BLOB)) + LENGTH(CAST(title AS BLOB))), 0) AS bytes, COUNT(*) AS cnt FROM notebooks WHERE user_id=?').get(userId);
  const libRow = db.prepare('SELECT COALESCE(SUM(LENGTH(CAST(content AS BLOB)) + LENGTH(CAST(title AS BLOB))), 0) AS bytes, COUNT(*) AS cnt FROM library_items WHERE user_id=?').get(userId);
  const prefRow = db.prepare('SELECT COALESCE(LENGTH(CAST(avatar_uri AS BLOB)), 0) AS bytes FROM user_preferences WHERE user_id=?').get(userId);
  const convBytes = Number(convRow?.bytes || 0);
  const nbBytes = Number(nbRow?.bytes || 0);
  const libBytes = Number(libRow?.bytes || 0) + Number(prefRow?.bytes || 0);
  const usedBytes = convBytes + nbBytes + libBytes;
  const limitBytes = getStorageLimitBytes(plan);
  return {
    usedBytes,
    limitBytes,
    limitGb: Math.round(limitBytes / (1024 * 1024 * 1024)),
    pct: Math.min(100, Math.round((usedBytes / limitBytes) * 1000) / 10),
    breakdown: {
      conversations: { bytes: convBytes, count: Number(convRow?.cnt || 0) },
      notebooks: { bytes: nbBytes, count: Number(nbRow?.cnt || 0) },
      media: { bytes: libBytes, count: Number(libRow?.cnt || 0) },
    },
  };
}

// Safe non-destructive schema upgrades for notebooks & conversations
["template TEXT NOT NULL DEFAULT 'organise'", "instructions TEXT NOT NULL DEFAULT ''", "sources_json TEXT NOT NULL DEFAULT '[]'", "pinned INTEGER NOT NULL DEFAULT 0"].forEach((colDef) => {
  try { db.exec(`ALTER TABLE notebooks ADD COLUMN ${colDef}`); } catch (_) {}
});
try { db.exec('ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0'); } catch (_) {}

// Storage endpoint (strictly scoped to authenticated user)
app.get('/api/storage', auth, (req, res) => {
  const stats = getUserStorageStats(req.user.id, effectivePlan(req.user));
  res.json({ storage: stats, plan: effectivePlan(req.user) });
});

// ---------- Conversations (strictly isolated per user_id) ----------
app.get('/api/conversations', auth, (req, res) => {
  const rows = db.prepare('SELECT id, title, messages_json, pinned, archived, created_at, updated_at FROM conversations WHERE user_id=? ORDER BY pinned DESC, updated_at DESC').all(req.user.id);
  const conversations = rows.map((r) => {
    let messages = [];
    try { const parsed = JSON.parse(r.messages_json || '[]'); if (Array.isArray(parsed)) messages = parsed; } catch (_) {}
    return { id: r.id, title: r.title, messages, pinned: !!r.pinned, archived: !!r.archived, createdAt: r.created_at, updatedAt: r.updated_at };
  });
  res.json({ conversations });
});

app.put('/api/conversations/:id', auth, (req, res) => {
  const id = String(req.params.id || '').trim().slice(0, 120);
  if (!id) return res.status(400).json({ error: 'Conversation id is required.' });
  const existing = db.prepare('SELECT user_id FROM conversations WHERE id=?').get(id);
  if (existing && existing.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  const title = String(req.body?.title || 'New session').trim().slice(0, 140) || 'New session';
  const rawMsgs = Array.isArray(req.body?.messages) ? req.body.messages.slice(-200) : [];
  const messagesJson = JSON.stringify(rawMsgs);
  const storage = getUserStorageStats(req.user.id, effectivePlan(req.user));
  const incomingBytes = Buffer.byteLength(messagesJson, 'utf8') + Buffer.byteLength(title, 'utf8');
  if (!existing && storage.usedBytes + incomingBytes > storage.limitBytes) {
    return res.status(413).json({
      error: `Storage limit reached (${storage.limitGb} GB). Upgrade for more storage.`,
      storageLimit: true,
      storage,
    });
  }
  const pinned = req.body?.pinned ? 1 : 0;
  const archived = req.body?.archived ? 1 : 0;
  const now = Date.now();
  const createdAt = Number(req.body?.createdAt) || now;
  const updatedAt = Number(req.body?.updatedAt) || now;
  db.prepare(`
    INSERT INTO conversations(id, user_id, title, messages_json, pinned, archived, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title=excluded.title,
      messages_json=excluded.messages_json,
      pinned=excluded.pinned,
      archived=excluded.archived,
      updated_at=excluded.updated_at
    WHERE conversations.user_id=excluded.user_id
  `).run(id, req.user.id, title, messagesJson, pinned, archived, createdAt, updatedAt);
  res.json({ ok: true, id, pinned: !!pinned, archived: !!archived, updatedAt });
});

app.delete('/api/conversations/:id', auth, (req, res) => {
  db.prepare('DELETE FROM conversations WHERE id=? AND user_id=?').run(String(req.params.id), req.user.id);
  res.json({ ok: true });
});

app.delete('/api/conversations', auth, (req, res) => {
  db.prepare('DELETE FROM conversations WHERE user_id=?').run(req.user.id);
  res.json({ ok: true });
});

// ---------- Notebooks ----------
app.get('/api/notebooks', auth, (req, res) => {
  const rows = db.prepare('SELECT id, title, template, instructions, sources_json, pinned, created_at FROM notebooks WHERE user_id=? ORDER BY pinned DESC, created_at DESC').all(req.user.id);
  const notebooks = rows.map((r) => {
    let sources = [];
    try { const parsed = JSON.parse(r.sources_json || '[]'); if (Array.isArray(parsed)) sources = parsed; } catch (_) {}
    return { id: r.id, title: r.title, template: r.template || 'organise', instructions: r.instructions || '', sources, pinned: !!r.pinned, createdAt: r.created_at };
  });
  res.json({ notebooks });
});

app.post('/api/notebooks', auth, (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 80);
  if (!title) return res.status(400).json({ error: 'Notebook title is required.' });
  const id = String(req.body?.id || `nb_${randomBytes(6).toString('hex')}`).slice(0, 80);
  const template = String(req.body?.template || 'organise').slice(0, 40);
  const instructions = String(req.body?.instructions || '').slice(0, 2000);
  const sources = Array.isArray(req.body?.sources) ? req.body.sources.slice(0, 50) : [];
  db.prepare('INSERT OR REPLACE INTO notebooks(id,user_id,title,template,instructions,sources_json) VALUES(?,?,?,?,?,?)')
    .run(id, req.user.id, title, template, instructions, JSON.stringify(sources));
  res.status(201).json({ notebook: { id, title, template, instructions, sources } });
});

app.put('/api/notebooks/:id', auth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const row = db.prepare('SELECT id, user_id, title, template, instructions, sources_json, pinned FROM notebooks WHERE id=? AND user_id=?').get(id, req.user.id);
  if (!row) return res.status(404).json({ error: 'Notebook not found.' });
  const title = req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 80) : row.title;
  const template = req.body?.template !== undefined ? String(req.body.template).slice(0, 40) : (row.template || 'organise');
  const instructions = req.body?.instructions !== undefined ? String(req.body.instructions).slice(0, 2000) : (row.instructions || '');
  const sources = Array.isArray(req.body?.sources) ? req.body.sources.slice(0, 50) : (() => { try { return JSON.parse(row.sources_json || '[]'); } catch { return []; } })();
  const pinned = req.body?.pinned !== undefined ? (req.body.pinned ? 1 : 0) : (row.pinned ? 1 : 0);
  db.prepare('UPDATE notebooks SET title=?, template=?, instructions=?, sources_json=?, pinned=? WHERE id=? AND user_id=?')
    .run(title, template, instructions, JSON.stringify(sources), pinned, id, req.user.id);
  res.json({ ok: true, notebook: { id, title, template, instructions, sources, pinned: !!pinned } });
});

app.delete('/api/notebooks/:id', auth, (req, res) => {
  db.prepare('DELETE FROM notebooks WHERE id=? AND user_id=?').run(String(req.params.id), req.user.id);
  res.json({ ok: true });
});

// ---------- Scheduled Tasks ----------
app.get('/api/scheduled', auth, (req, res) => {
  const rows = db.prepare('SELECT id, title, prompt, schedule_label, created_at FROM scheduled_tasks WHERE user_id=? ORDER BY created_at DESC').all(req.user.id);
  res.json({ tasks: rows });
});

app.post('/api/scheduled', auth, (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 100);
  const prompt = String(req.body?.prompt || title).trim().slice(0, 1000);
  const scheduleLabel = String(req.body?.scheduleLabel || 'Daily · 09:00').trim().slice(0, 60);
  if (!title) return res.status(400).json({ error: 'Task title is required.' });
  const id = `sch_${randomBytes(6).toString('hex')}`;
  db.prepare('INSERT INTO scheduled_tasks(id,user_id,title,prompt,schedule_label) VALUES(?,?,?,?,?)').run(id, req.user.id, title, prompt, scheduleLabel);
  res.status(201).json({ task: { id, title, prompt, schedule_label: scheduleLabel } });
});

app.delete('/api/scheduled/:id', auth, (req, res) => {
  db.prepare('DELETE FROM scheduled_tasks WHERE id=? AND user_id=?').run(String(req.params.id), req.user.id);
  res.json({ ok: true });
});

// ---------- Library (Documents, Styles, Media) ----------
app.get('/api/library', auth, (req, res) => {
  const rows = db.prepare('SELECT id, kind, title, content, created_at FROM library_items WHERE user_id=? ORDER BY created_at DESC LIMIT 200').all(req.user.id);
  res.json({ items: rows });
});

app.post('/api/library', auth, (req, res) => {
  const kind = String(req.body?.kind || 'doc');
  if (!['doc', 'style', 'media'].includes(kind)) return res.status(400).json({ error: 'Invalid library item kind.' });
  const title = String(req.body?.title || 'Untitled').trim().slice(0, 120);
  const content = String(req.body?.content || '').slice(0, 20000);
  const id = `lib_${randomBytes(6).toString('hex')}`;
  db.prepare('INSERT INTO library_items(id,user_id,kind,title,content) VALUES(?,?,?,?,?)').run(id, req.user.id, kind, title, content);
  res.status(201).json({ item: { id, kind, title, content } });
});

app.delete('/api/library/:id', auth, (req, res) => {
  db.prepare('DELETE FROM library_items WHERE id=? AND user_id=?').run(String(req.params.id), req.user.id);
  res.json({ ok: true });
});


// ---------- Avatar Image Upload (persisted in SQLite database) ----------
app.put('/api/user/avatar', auth, (req, res) => {
  const raw = String(req.body?.imageData || req.body?.avatarData || '').trim();
  if (!raw) return res.status(400).json({ error: 'Provide an image as a base64 data URI.' });
  const match = raw.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return res.status(400).json({ error: 'Unsupported image format. Use JPEG, PNG, or WebP.' });
  if (raw.length > 2_800_000) return res.status(413).json({ error: 'Avatar image is too large (max ~2 MB).' });
  db.prepare('UPDATE users SET avatar_data=? WHERE id=?').run(raw, req.user.id);
  db.prepare(`INSERT INTO user_preferences(user_id,avatar_uri,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET avatar_uri=excluded.avatar_uri, updated_at=CURRENT_TIMESTAMP`).run(req.user.id, raw);
  const freshUser = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  res.json({ ok: true, avatarData: raw, user: safeUser(freshUser) });
});

app.delete('/api/user/avatar', auth, (req, res) => {
  db.prepare('UPDATE users SET avatar_data=NULL WHERE id=?').run(req.user.id);
  db.prepare('UPDATE user_preferences SET avatar_uri=NULL, updated_at=CURRENT_TIMESTAMP WHERE user_id=?').run(req.user.id);
  const freshUser = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  res.json({ ok: true, avatarData: null, user: safeUser(freshUser) });
});

// ---- learning engine (pure, test-extractable) ----
const KNOWLEDGE_CATEGORIES = ['instruction', 'correction', 'fact', 'preference', 'technical', 'repeated_question', 'failure', 'concept'];
const KNOWLEDGE_SCOPES = ['personal', 'shared', 'system'];
const KNOWLEDGE_STATUSES = ['unverified', 'verified', 'pending_review', 'rejected', 'superseded'];
const LEARN_STOPWORDS = new Set(('the a an and or of to in is it its this that these those i you he she we they my your his her our their me him them us be are was were been being have has had do does did will would shall should can could may might must not no yes if then else when while at by for with about as into through after over between out against during without before under around among please tell give make know think want like just really very so such than too also').split(' '));
function normalizeKnowledgeText(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
}
function knowledgeTokens(normalized) {
  return String(normalized || '').split(' ').filter((w) => w.length > 2 && !LEARN_STOPWORDS.has(w));
}
function knowledgeTopicKey(normalized) {
  return [...new Set(knowledgeTokens(normalized))].sort().slice(0, 6).join('-');
}
function containsSensitiveKnowledge(text) {
  const t = String(text || '');
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(t)) return true;
  if (/(password|passwd|api[_ ]?key|secret|access[_ ]?token|auth[_ ]?token)\s*[:=]/i.test(t)) return true;
  if (/\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AKIA[A-Z0-9]{8,}|xox[bpas]-[A-Za-z0-9-]{8,})\b/.test(t)) return true;
  if (/(\d{4}[\s-]){3}\d{4}/.test(t)) return true;
  const digits = t.replace(/[^\d]/g, '');
  if (digits.length >= 9 && digits.length <= 15 && /\b(phone|number|contact|whatsapp|call me)\b/i.test(t)) return true;
  return false;
}
function classifyKnowledgeText(text) {
  const t = String(text || '').trim();
  const low = t.toLowerCase();
  const explicitTeach = /\b(learn this|remember this|remember that|let me teach you|teach you something|update your understanding|this is how (it|this) works|note that)\b/.test(low);
  if (/\b(you made a mistake|you got (it|that) wrong|that'?s wrong|that is wrong|incorrect|correction\s*:|not correct)\b/.test(low)) return { category: 'correction', explicitTeach: true, confidence: 0.9 };
  if (/\b(doesn'?t work|not working|stopped working|keeps crashing|always fails|is broken)\b/.test(low) && /\b(you|sixminds|app|it)\b/.test(low)) return { category: 'failure', explicitTeach, confidence: 0.7 };
  if (t.includes('?') && /\b(again|once more)\b|you didn'?t answer|you did not answer|as i (asked|said) before/.test(low)) return { category: 'repeated_question', explicitTeach, confidence: 0.65 };
  if (/^(always|never|from now on|please always|make sure you|you should always|respond (in|with)|reply in)\b/.test(low) || (explicitTeach && /\b(always|never|from now on)\b/.test(low))) return { category: 'instruction', explicitTeach, confidence: explicitTeach ? 0.9 : 0.75 };
  if (/\b(i prefer|i like|i love|i don'?t like|i hate|my favou?rite)\b/.test(low)) return { category: 'preference', explicitTeach, confidence: explicitTeach ? 0.9 : 0.7 };
  if (/\b(api|sdk|endpoint|database|sql|javascript|typescript|python|react native|react|node|server|function|algorithm)\b/.test(low) && t.length >= 20) return { category: 'technical', explicitTeach, confidence: explicitTeach ? 0.85 : 0.6 };
  if (/\b(means|is defined as|refers to|is a|are a|is an)\b/.test(low) && !t.endsWith('?')) return { category: 'concept', explicitTeach, confidence: explicitTeach ? 0.85 : 0.55 };
  return { category: 'fact', explicitTeach, confidence: explicitTeach ? 0.85 : 0.5 };
}
function extractLearningsFromChat(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const sentences = raw.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const strongFact = /\b(my name is|based in|living in|i am building|i'?m building|i am working on|my (business|company|shop|brand|project|app) is|is called|is named)\b/i;
  const out = [];
  const seen = new Set();
  for (const s of sentences) {
    if (s.length < 8 || s.length > 400) continue;
    if (containsSensitiveKnowledge(s)) continue;
    const c = classifyKnowledgeText(s);
    const isQuestion = s.trim().endsWith('?');
    const keep = c.explicitTeach || c.category === 'correction' || c.category === 'preference' || c.category === 'instruction' || (strongFact.test(s) && !isQuestion) || (c.category === 'concept' && !isQuestion);
    if (!keep) continue;
    const normalized = normalizeKnowledgeText(s);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({ original_text: s.slice(0, 400), normalized_text: normalized, category: c.category, confidence: c.confidence, explicit_teach: c.explicitTeach });
    if (out.length >= 3) break;
  }
  return out;
}
function rankKnowledgeItems(query, items, limit = 6) {
  const qToks = new Set(knowledgeTokens(normalizeKnowledgeText(query)));
  if (!qToks.size) return [];
  const list = (items || []).filter((it) => it && it.normalized_text);
  if (!list.length) return [];
  const df = new Map();
  const itemToks = list.map((it) => {
    const toks = new Set(knowledgeTokens(it.normalized_text));
    toks.forEach((t) => df.set(t, (df.get(t) || 0) + 1));
    return toks;
  });
  const N = Math.max(1, list.length);
  const scored = [];
  list.forEach((it, i) => {
    const toks = itemToks[i];
    let score = 0;
    qToks.forEach((t) => { if (toks.has(t)) score += Math.log((N + 1) / ((df.get(t) || 0) + 0.5)) + 0.5; });
    if (score <= 0) return;
    score /= Math.sqrt(Math.max(1, toks.size));
    if (it.verification_status === 'verified') score += 1.5;
    if (it.scope === 'personal') score += 0.25;
    scored.push({ ...it, score: Math.round(score * 1000) / 1000 });
  });
  scored.sort((a, b) => (b.score - a.score) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return scored.slice(0, Math.max(1, Math.min(10, limit || 6)));
}
function markKnowledgeConflicts(items) {
  // Two items conflict when they talk about the same thing (high token
  // overlap) but their normalized statements differ — e.g. an old fact and
  // its correction that have not been superseded yet (different scopes).
  const list = items || [];
  const tokenSets = list.map((it) => new Set(knowledgeTokens(it.normalized_text)));
  return list.map((it, i) => {
    let conflict = false;
    for (let j = 0; j < list.length && !conflict; j++) {
      if (j === i || list[j].normalized_text === it.normalized_text) continue;
      const a = tokenSets[i];
      const b = tokenSets[j];
      if (!a.size || !b.size) continue;
      let inter = 0;
      a.forEach((t) => { if (b.has(t)) inter++; });
      const union = a.size + b.size - inter;
      if (union > 0 && inter / union >= 0.5) conflict = true;
    }
    return { ...it, conflict };
  });
}
// ---- end learning engine (pure) ----

const isAdminEmail = (email) => ADMIN_EMAILS.has(String(email || '').toLowerCase());
function knowledgeRow(r) {
  if (!r) return null;
  return {
    id: r.id, userId: r.user_id, scope: r.scope, category: r.category,
    originalText: r.original_text, normalizedText: r.normalized_text, topicKey: r.topic_key,
    sourceType: r.source_type, sourceRef: r.source_ref, confidence: r.confidence,
    verificationStatus: r.verification_status, version: r.version, supersedesId: r.supersedes_id,
    useCount: r.use_count, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
function insertKnowledge({ userId, scope, category, originalText, sourceType = 'explicit_teach', sourceRef = null, confidence = 0.7, verificationStatus = 'unverified', supersedesId = null, version = 1 }) {
  const normalized = normalizeKnowledgeText(originalText);
  if (!normalized) return null;
  const findByKey = (onlyActive) => {
    const where = userId == null
      ? `scope=? AND user_id IS NULL AND normalized_text=? ${onlyActive ? "AND verification_status NOT IN ('superseded','rejected')" : ''}`
      : `scope=? AND user_id=? AND normalized_text=? ${onlyActive ? "AND verification_status NOT IN ('superseded','rejected')" : ''}`;
    const params = userId == null ? [scope, normalized] : [scope, userId, normalized];
    return db.prepare(`SELECT * FROM knowledge_items WHERE ${where} ORDER BY id DESC LIMIT 1`).get(...params);
  };
  const existing = findByKey(true);
  if (existing && !supersedesId) return { item: knowledgeRow(existing), deduped: true };
  try {
    const info = db.prepare(`
      INSERT INTO knowledge_items(user_id, scope, category, original_text, normalized_text, topic_key, source_type, source_ref, confidence, verification_status, version, supersedes_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(userId, scope, category, String(originalText).slice(0, 1000), normalized, knowledgeTopicKey(normalized), sourceType, sourceRef, confidence, verificationStatus, version, supersedesId);
    return { item: knowledgeRow(db.prepare('SELECT * FROM knowledge_items WHERE id=?').get(info.lastInsertRowid)), deduped: false };
  } catch (e) {
    // UNIQUE(user_id, scope, normalized_text) hit a superseded/rejected row:
    // revive that row as the new active version instead of failing.
    const revived = findByKey(false);
    if (!revived) throw e;
    db.prepare(`UPDATE knowledge_items SET category=?, original_text=?, topic_key=?, source_type=?, source_ref=?, confidence=?, verification_status=?, version=version+1, supersedes_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(category, String(originalText).slice(0, 1000), knowledgeTopicKey(normalized), sourceType, sourceRef, confidence, verificationStatus, supersedesId, revived.id);
    return { item: knowledgeRow(db.prepare('SELECT * FROM knowledge_items WHERE id=?').get(revived.id)), deduped: true };
  }
}
function relevantKnowledge(userId, query, limit = 6) {
  const rows = db.prepare(`
    SELECT * FROM knowledge_items
    WHERE verification_status NOT IN ('superseded','rejected')
      AND ((user_id=? AND scope='personal') OR (scope IN ('shared','system') AND verification_status='verified'))
    ORDER BY updated_at DESC LIMIT 800
  `).all(userId);
  const ranked = markKnowledgeConflicts(rankKnowledgeItems(query, rows, limit));
  for (const r of ranked) {
    try { db.prepare('UPDATE knowledge_items SET use_count=use_count+1 WHERE id=?').run(r.id); } catch {}
  }
  return ranked.map((r) => ({ ...knowledgeRow(r), score: r.score, conflict: !!r.conflict }));
}
function buildEvalReport() {
  const n = (sql, ...p) => Number(db.prepare(sql).get(...p)?.n || 0);
  const active = `verification_status NOT IN ('superseded','rejected')`;
  const byScope = Object.fromEntries(db.prepare(`SELECT scope, COUNT(*) AS n FROM knowledge_items WHERE ${active} GROUP BY scope`).all().map((r) => [r.scope, r.n]));
  const byStatus = Object.fromEntries(db.prepare(`SELECT verification_status, COUNT(*) AS n FROM knowledge_items GROUP BY verification_status`).all().map((r) => [r.verification_status, r.n]));
  const byCategory = Object.fromEntries(db.prepare(`SELECT category, COUNT(*) AS n FROM knowledge_items WHERE ${active} GROUP BY category`).all().map((r) => [r.category, r.n]));
  const corrections = n(`SELECT COUNT(*) AS n FROM knowledge_items WHERE category='correction' AND ${active}`);
  const pendingShared = n(`SELECT COUNT(*) AS n FROM knowledge_items WHERE scope='shared' AND verification_status='pending_review'`);
  const fbPos = n(`SELECT COUNT(*) AS n FROM feedback_events WHERE rating=1`);
  const fbNeg = n(`SELECT COUNT(*) AS n FROM feedback_events WHERE rating=-1`);
  const fbProblems = n(`SELECT COUNT(*) AS n FROM feedback_events WHERE kind='report_problem'`);
  const tasksByStatus = Object.fromEntries(db.prepare(`SELECT status, COUNT(*) AS n FROM improvement_tasks GROUP BY status`).all().map((r) => [r.status, r.n]));
  const examples = (sql) => db.prepare(sql).all().map((r) => String(r.explanation || '').slice(0, 160)).filter(Boolean).slice(0, 3);
  const weaknesses = [];
  const addWeakness = (key, label, evidenceCount, likelyCause, proposedImprovement, expectedBenefit, testingRequirements, ex) => {
    if (evidenceCount > 0) weaknesses.push({ key, label, evidenceCount, frequency: evidenceCount, likelyCause, proposedImprovement, expectedBenefit, testingRequirements, examples: ex || [] });
  };
  addWeakness('negative_ratings', 'Users rated responses negatively', fbNeg,
    'Answers that miss the request, lack grounding, or tone/format problems (needs per-case review of explanations).',
    'Review negative-feedback explanations in the Developer Console, turn recurring causes into knowledge corrections or prompt fixes, then re-check ratings.',
    'Fewer negative ratings on similar questions.', 'tests/learning.integration.test.mjs (feedback flow) + targeted QA prompts for the top cause.', examples(`SELECT explanation FROM feedback_events WHERE rating=-1 AND explanation IS NOT NULL ORDER BY id DESC LIMIT 3`));
  addWeakness('user_corrections', 'Users repeatedly correct SixMinds', corrections,
    'Missing or outdated learned knowledge for topics users ask about.',
    'Verified corrections already enter retrieval for their owner; review correction themes weekly and promote broadly useful ones to shared knowledge after admin verification.',
    'Fewer repeat corrections on corrected topics.', 'Correction supersedes old item (integration test) + relevant-endpoint returns the corrected text.', examples(`SELECT original_text AS explanation FROM knowledge_items WHERE category='correction' AND ${active} ORDER BY id DESC LIMIT 3`));
  addWeakness('reported_problems', 'Users report recurring problems', fbProblems,
    'A specific failure mode users can see but the model cannot (tool failures, formatting, wrong artefacts).',
    'Triage reported-problem explanations into improvement tasks; fix the top recurring cause in a sandbox branch before proposing deployment.',
    'Fewer user-reported failures.', 'Reproduce from the explanation, add a regression test, run tests/learning.integration.test.mjs.', examples(`SELECT explanation FROM feedback_events WHERE kind='report_problem' ORDER BY id DESC LIMIT 3`));
  addWeakness('shared_review_backlog', 'Shared knowledge awaiting verification', pendingShared,
    'Users submitted shared knowledge faster than admins review it.',
    'Admin reviews pending shared submissions in the Developer Console (verify or reject). Never auto-verify shared knowledge.',
    'Verified shared knowledge becomes retrievable by everyone.', 'Integration test: pending shared item is invisible to other users until verified.');
  return {
    generatedAt: new Date().toISOString(),
    counts: { knowledgeByScope: byScope, knowledgeByStatus: byStatus, knowledgeByCategory: byCategory, corrections, pendingShared, feedbackPositive: fbPos, feedbackNegative: fbNeg, feedbackProblems: fbProblems, tasksByStatus },
    weaknesses,
    thresholds: { taskMinEvidence: 2 },
  };
}
function runEvalSession(createdBy = null) {
  const report = buildEvalReport();
  const created = [];
  const existing = [];
  for (const w of report.weaknesses) {
    if (w.evidenceCount < (report.thresholds.taskMinEvidence || 2)) continue;
    const open = db.prepare(`SELECT id FROM improvement_tasks WHERE weakness_key=? AND status IN ('proposed','approved') LIMIT 1`).get(w.key);
    if (open) { existing.push(w.key); continue; }
    const info = db.prepare(`INSERT INTO improvement_tasks(weakness_key, title, evidence, status, created_by) VALUES(?,?,?,'proposed',?)`)
      .run(w.key, `Improve: ${w.label}`, JSON.stringify({ evidenceCount: w.evidenceCount, likelyCause: w.likelyCause, proposedImprovement: w.proposedImprovement, expectedBenefit: w.expectedBenefit, testingRequirements: w.testingRequirements, examples: w.examples }), createdBy);
    created.push(db.prepare('SELECT * FROM improvement_tasks WHERE id=?').get(info.lastInsertRowid));
  }
  return { created: created.filter(Boolean).map((r) => ({ id: r.id, weaknessKey: r.weakness_key, title: r.title, status: r.status })), existing, counts: report.counts };
}
const AUTO_IMPROVE_MINUTES = Number(process.env.SIXMINDS_AUTO_IMPROVE_MINUTES || 0);
if (AUTO_IMPROVE_MINUTES > 0) {
  const timer = setInterval(() => {
    try {
      const r = runEvalSession(null);
      if (r.created.length) console.log(`[SixMinds Self-Improve] ${r.created.length} improvement task(s) proposed for human review.`);
    } catch (e) { console.warn('[SixMinds Self-Improve]', e.message); }
  }, AUTO_IMPROVE_MINUTES * 60 * 1000);
  if (timer.unref) timer.unref();
}
const validKnowledgeText = (v) => { const t = String(v || '').trim(); return t.length >= 3 && t.length <= 1000 ? t : null; };
const SENSITIVE_MSG = 'This looks like private or secret information (contact details, passwords, keys or card numbers). Server knowledge never stores those — on-device memory still can.';

app.post('/api/knowledge/learn', auth, (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (text.length < 3) return res.json({ learned: [] });
  const learned = [];
  for (const it of extractLearningsFromChat(text.slice(0, 4000))) {
    const r = insertKnowledge({
      userId: req.user.id, scope: 'personal', category: it.category, originalText: it.original_text,
      sourceType: 'conversation', sourceRef: req.body?.sourceRef ? String(req.body.sourceRef).slice(0, 120) : null,
      confidence: it.confidence, verificationStatus: it.explicit_teach ? 'verified' : 'unverified',
    });
    if (r?.item) learned.push(r.item);
  }
  res.json({ learned });
});

app.post('/api/knowledge', auth, (req, res) => {
  const text = validKnowledgeText(req.body?.text);
  if (!text) return res.status(400).json({ error: 'Teach SixMinds with a short statement (3–1000 characters).' });
  if (containsSensitiveKnowledge(text)) return res.status(400).json({ error: SENSITIVE_MSG });
  let scope = String(req.body?.scope || 'personal').toLowerCase();
  if (!KNOWLEDGE_SCOPES.includes(scope)) scope = 'personal';
  if (scope === 'system' && !isAdminEmail(req.user.email)) return res.status(403).json({ error: 'System knowledge can only be added by an administrator.' });
  const c = classifyKnowledgeText(text);
  const r = insertKnowledge({
    userId: req.user.id, scope, category: c.category, originalText: text,
    sourceType: 'explicit_teach', confidence: Math.max(c.confidence, 0.85),
    verificationStatus: scope === 'shared' ? 'pending_review' : 'verified',
  });
  res.json({ knowledge: r?.item || null, deduped: !!r?.deduped });
});

app.get('/api/knowledge/relevant', auth, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ items: [] });
  res.json({ items: relevantKnowledge(req.user.id, q, Number(req.query.limit || 6)) });
});

app.get('/api/knowledge', auth, (req, res) => {
  const admin = isAdminEmail(req.user.email);
  const scopeQ = String(req.query.scope || 'all').toLowerCase();
  const statusQ = String(req.query.status || '').toLowerCase();
  let rows;
  if (scopeQ === 'personal') {
    rows = db.prepare(`SELECT * FROM knowledge_items WHERE user_id=? AND verification_status!='superseded' ORDER BY updated_at DESC LIMIT 500`).all(req.user.id);
  } else if (scopeQ === 'shared') {
    rows = db.prepare(`SELECT * FROM knowledge_items WHERE scope='shared' AND verification_status!='superseded' AND (verification_status='verified' OR user_id=?${admin ? ' OR 1=1' : ''}) ORDER BY updated_at DESC LIMIT 500`).all(req.user.id);
  } else if (scopeQ === 'system') {
    rows = db.prepare(`SELECT * FROM knowledge_items WHERE scope='system' AND verification_status='verified' ORDER BY updated_at DESC LIMIT 500`).all();
  } else {
    rows = [
      ...db.prepare(`SELECT * FROM knowledge_items WHERE user_id=? AND scope='personal' AND verification_status!='superseded' ORDER BY updated_at DESC LIMIT 500`).all(req.user.id),
      ...db.prepare(`SELECT * FROM knowledge_items WHERE scope='shared' AND verification_status!='superseded' AND (verification_status='verified' OR user_id=?${admin ? ' OR 1=1' : ''}) ORDER BY updated_at DESC LIMIT 500`).all(req.user.id),
      ...db.prepare(`SELECT * FROM knowledge_items WHERE scope='system' AND verification_status='verified' ORDER BY updated_at DESC LIMIT 200`).all(),
    ];
  }
  if (KNOWLEDGE_STATUSES.includes(statusQ)) rows = rows.filter((r) => r.verification_status === statusQ);
  res.json({ knowledge: rows.map(knowledgeRow), isAdmin: admin });
});

app.post('/api/knowledge/:id/correct', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM knowledge_items WHERE id=?').get(Number(req.params.id));
  if (!row || (row.user_id !== req.user.id && !isAdminEmail(req.user.email))) return res.status(404).json({ error: 'Knowledge item not found.' });
  const correction = validKnowledgeText(req.body?.correction);
  if (!correction) return res.status(400).json({ error: 'Enter a correction (3–1000 characters).' });
  if (containsSensitiveKnowledge(correction)) return res.status(400).json({ error: SENSITIVE_MSG });
  const r = insertKnowledge({
    userId: row.user_id, scope: row.scope, category: 'correction', originalText: correction,
    sourceType: 'correction', sourceRef: req.body?.sourceRef ? String(req.body.sourceRef).slice(0, 120) : null,
    confidence: 0.9, verificationStatus: row.scope === 'shared' ? 'pending_review' : 'verified',
    supersedesId: row.id, version: (row.version || 1) + 1,
  });
  if (!r?.item) return res.status(400).json({ error: 'Correction could not be saved.' });
  if (r.deduped && r.item.id === row.id) return res.json({ knowledge: r.item, unchanged: true });
  db.prepare(`UPDATE knowledge_items SET verification_status='superseded', updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(row.id);
  res.json({ knowledge: r.item, supersedesId: row.id });
});

app.post('/api/knowledge/:id/verify', requireAdmin, (req, res) => {
  const status = String(req.body?.status || '').toLowerCase();
  if (!['verified', 'rejected'].includes(status)) return res.status(400).json({ error: "status must be 'verified' or 'rejected'." });
  const row = db.prepare('SELECT * FROM knowledge_items WHERE id=?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Knowledge item not found.' });
  db.prepare(`UPDATE knowledge_items SET verification_status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(status, row.id);
  res.json({ knowledge: knowledgeRow(db.prepare('SELECT * FROM knowledge_items WHERE id=?').get(row.id)) });
});

app.delete('/api/knowledge/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM knowledge_items WHERE id=?').get(Number(req.params.id));
  if (!row || (row.user_id !== req.user.id && !isAdminEmail(req.user.email))) return res.status(404).json({ error: 'Knowledge item not found.' });
  db.prepare('DELETE FROM knowledge_items WHERE id=?').run(row.id);
  res.json({ ok: true });
});

app.post('/api/feedback', auth, (req, res) => {
  const ratingRaw = Number(req.body?.rating || 0);
  const rating = [-1, 0, 1].includes(ratingRaw) ? ratingRaw : 0;
  let kind = String(req.body?.kind || 'rating').toLowerCase();
  if (!['rating', 'correct', 'teach', 'confirm', 'report_problem'].includes(kind)) kind = 'rating';
  const clip = (v) => { const t = String(v || '').trim(); return t ? t.slice(0, 1000) : null; };
  const explanation = clip(req.body?.explanation);
  const teachText = clip(req.body?.teachText);
  let knowledge = null;
  const toLearn = teachText || (kind === 'correct' || kind === 'teach' ? explanation : '');
  if (toLearn && toLearn.length >= 3 && !containsSensitiveKnowledge(toLearn)) {
    const c = classifyKnowledgeText(toLearn);
    const category = kind === 'correct' ? 'correction' : c.category;
    const r = insertKnowledge({
      userId: req.user.id, scope: 'personal', category, originalText: toLearn,
      sourceType: 'feedback', sourceRef: req.body?.conversationId ? String(req.body.conversationId).slice(0, 120) : null,
      confidence: Math.max(c.confidence, 0.8), verificationStatus: 'verified',
    });
    knowledge = r?.item || null;
  }
  const info = db.prepare(`INSERT INTO feedback_events(user_id, conversation_id, message_id, rating, kind, explanation, knowledge_id) VALUES(?,?,?,?,?,?,?)`)
    .run(req.user.id, req.body?.conversationId ? String(req.body.conversationId).slice(0, 120) : null, req.body?.messageId ? String(req.body.messageId).slice(0, 120) : null, rating, kind, explanation, knowledge?.id || null);
  res.json({ ok: true, feedbackId: info.lastInsertRowid, knowledge });
});

app.get('/api/eval/report', requireAdmin, (_req, res) => {
  res.json(buildEvalReport());
});

app.post('/api/eval/session', requireAdmin, (req, res) => {
  res.json(runEvalSession(req.user?.id || null));
});

app.get('/api/eval/tasks', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT * FROM improvement_tasks ORDER BY id DESC LIMIT 100').all();
  res.json({ tasks: rows.map((r) => ({ id: r.id, weaknessKey: r.weakness_key, title: r.title, evidence: r.evidence, status: r.status, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at })) });
});

app.post('/api/eval/tasks/:id/status', requireAdmin, (req, res) => {
  const status = String(req.body?.status || '').toLowerCase();
  if (!['approved', 'rejected', 'done'].includes(status)) return res.status(400).json({ error: "status must be 'approved', 'rejected' or 'done'." });
  const row = db.prepare('SELECT * FROM improvement_tasks WHERE id=?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Task not found.' });
  db.prepare(`UPDATE improvement_tasks SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(status, row.id);
  res.json({ ok: true, id: row.id, status });
});

// ---------- Protected Admin Dashboard & Spending Controls ----------
app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const monthKey = currentMonthKey();
  const dayKey = today();
  const totalUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const monthTokens = db.prepare(`
    SELECT
      COALESCE(SUM(input_tokens), 0) AS inputTokens,
      COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
      COALESCE(SUM(output_tokens), 0) AS outputTokens,
      COALESCE(SUM(cost_usd), 0) AS costUsd,
      COUNT(*) AS requests
    FROM token_ledger WHERE substr(created_at, 1, 7) = ?
  `).get(monthKey);
  const todayTokens = db.prepare(`
    SELECT COALESCE(SUM(cost_usd), 0) AS costUsd, COUNT(*) AS requests
    FROM token_ledger WHERE substr(created_at, 1, 10) = ?
  `).get(dayKey);
  const planRows = db.prepare('SELECT plan, COUNT(*) AS count FROM users GROUP BY plan').all();
  const alerts = db.prepare('SELECT threshold_pct, spent_usd, budget_usd, month_key, created_at FROM budget_alerts WHERE month_key=? ORDER BY threshold_pct ASC').all(monthKey);
  const budgetPct = GLOBAL_BUDGET_USD > 0 ? Number(((Number(monthTokens.costUsd || 0) / GLOBAL_BUDGET_USD) * 100).toFixed(2)) : 0;
  res.json({
    monthKey,
    totalUsers,
    usersByPlan: planRows,
    budget: {
      globalBudgetUsd: GLOBAL_BUDGET_USD,
      spentMonthUsd: Number((monthTokens.costUsd || 0).toFixed(6)),
      spentTodayUsd: Number((todayTokens.costUsd || 0).toFixed(6)),
      budgetUsedPercent: budgetPct,
      killSwitchActive: runtimeKillSwitch,
    },
    tokensMonth: {
      inputTokens: Number(monthTokens.inputTokens || 0),
      cachedInputTokens: Number(monthTokens.cachedInputTokens || 0),
      outputTokens: Number(monthTokens.outputTokens || 0),
      requests: Number(monthTokens.requests || 0),
    },
    requestsToday: Number(todayTokens.requests || 0),
    alerts,
  });
});

app.get('/api/admin/alerts', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT id, threshold_pct, spent_usd, budget_usd, month_key, created_at FROM budget_alerts ORDER BY id DESC LIMIT 100').all();
  res.json({ alerts: rows });
});

app.post('/api/admin/kill-switch', requireAdmin, (req, res) => {
  runtimeKillSwitch = Boolean(req.body?.active);
  console.warn(`[SixMinds Admin] AI kill switch set to: ${runtimeKillSwitch}`);
  res.json({ ok: true, killSwitchActive: runtimeKillSwitch });
});

app.all('/api/ai', auth, async (req,res) => {
  if (!['GET','POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed.' });
  await proxyAI(req,res,{ target: req.query.target, path: req.query.path });
});
app.use((err, _req, res, _next) => { console.error('[SixMinds API]', err.message); res.status(500).json({ error: 'Unexpected server error.' }); });

app.listen(PORT, HOST, () => console.log(`[SixMinds] API listening on http://${HOST}:${PORT}`));
