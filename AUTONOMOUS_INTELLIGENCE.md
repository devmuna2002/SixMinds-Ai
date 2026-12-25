# SixMinds Autonomous Intelligence — Architecture & Increment Plan

Implemented incrementally on the existing app (no rebuild, no feature removals).
This document records the inspection findings, what is live now, and the
honest roadmap for the remaining modules. Nothing below is simulated:
every "implemented" item is backed by the endpoints/tests listed.

## Inspection findings (before implementation)

| Area | Current state |
|---|---|
| Database | SQLite via `better-sqlite3`, `backend/data/lix.sqlite`; inline `CREATE TABLE IF NOT EXISTS`, no migration framework (`backend/server.js:61`) |
| AI providers | OpenAI-compatible proxy at `/api/ai` (server enforces `LUNA_MODEL`, default `gpt-6-luna`), Pollinations fallback; Gemini appears only as an image-model ID routed through the proxy. No embeddings anywhere |
| Conversations | Client AsyncStorage (`lix_conversations_v2_<uid>`), synced to SQLite `conversations.messages_json`, strictly per `user_id` |
| Auth / isolation | Opaque session tokens (`X-Auth-Token`, SHA-256 hash stored, 30-day). No `role` column; admin = `ADMIN_API_KEY` header or `ADMIN_EMAILS` env via `requireAdmin`. Every query scoped by `user_id` |
| Memory (pre-existing) | Client-local only: regex extractors in `src/ai.js`, AsyncStorage `lix_memory_v1`, injected into prompts in `App.js`. No server memory, no persisted feedback (thumbs were local colour toggles) |
| Evaluation | `evaluateReply` in `src/ai.js` (empty / claims-cannot-generate / robotic-disclaimer). No logging |
| Scheduling | `scheduled_tasks` rows are inert records; no server cron/`setInterval` existed |

## Increment 1 (implemented)

### Module 1 — Continuous Learning Engine (backend `server.js`, pure block between the learning-engine markers)
- `knowledge_items` table: id, user, scope (`personal|shared|system`), category
  (`instruction|correction|fact|preference|technical|repeated_question|failure|concept`),
  original + normalized text, topic key, source type/ref, confidence,
  verification status (`unverified|verified|pending_review|rejected|superseded`),
  version + `supersedes_id`, use count, timestamps. DB unique key on
  `(user_id, scope, normalized_text)` plus code-level dedupe/revive.
- Explicit-teach detection: “Learn this”, “Remember this/that”, “Let me teach
  you…”, “Update your understanding”, “This is how it works”, “You made a
  mistake…”. Explicit teaches are verified for the owner; auto-extracted chat
  statements are `unverified`; shared submissions are `pending_review` until an
  admin verifies. Corrections insert a new version and supersede the old item.
- Privacy: emails, phone/context numbers, card-like numbers, passwords, API
  keys/secrets are rejected/skipped and never enter server knowledge.
  Personal rows are owner-only; shared rows are invisible to others until verified.

### Module 2 — Retrieval (v1: lexical; embeddings-ready)
- `GET /api/knowledge/relevant?q=` returns at most 10 items (never the whole
  DB: candidates are capped at 800 recent rows server-side, ranked by
  IDF-weighted token overlap + verified/personal bonuses, conflicts flagged by
  token-overlap Jaccard on differing statements). `use_count` increments.
- Client integration: `App.js` send flow fires `apiKnowledgeLearn` and splices
  a `LEARNED KNOWLEDGE` system block (with unconfirmed/conflict markers) next
  to the existing on-device memory block. Best-effort with a 2s race — sending
  never blocks on learning.
- Roadmap: embeddings + vector index behind the same endpoint (store vectors
  in a `knowledge_vectors` table; lexical ranking stays as fallback). No fake
  vectors are stored today.

### Module 3 + 11 — Self-evaluation & performance measurement
- `feedback_events` (rating/kind/explanation/linked knowledge) +
  `GET /api/eval/report` (admin): counts by scope/status/category, corrections,
  pending shared, feedback +/−/problems, task statuses, and weaknesses with
  evidence count, likely cause, proposed improvement, expected benefit,
  testing requirements and example quotes. Single ratings never create tasks
  (threshold: ≥2 evidence events).
- `POST /api/eval/session` runs the analysis and proposes deduped
  `improvement_tasks`. Optional scheduling via
  `SIXMINDS_AUTO_IMPROVE_MINUTES` (off by default). Tasks move
  `proposed → approved → done` (or `rejected`) only via admin endpoints.

### Module 9 — Feedback → learning
- Thumbs now persist (`POST /api/feedback`). Message “…” menu gains
  **Correct this answer** and **Teach SixMinds**, opening a modal that saves a
  correction/teach as verified personal knowledge. Settings → General →
  Learning lets users teach directly, choose personal/shared scope, list,
  delete, and (admins) verify/reject pending shared items.

### Module 10 — Model independence
Knowledge/feedback/evaluation live in SQLite behind provider-neutral
endpoints; the `/api/ai` proxy, providers, image and transcription paths are
unchanged. Swapping `LUNA_MODEL`/provider loses nothing learned.

### Module 8 — Developer Console (admin-only, gated by `user.isAdmin`)
Settings → Developer Console (visible only when the signed-in email is in
`ADMIN_EMAILS`; `safeUser` now exposes `isAdmin`): learning activity counts,
detected weaknesses, improvement-session runner, task approve/done/reject,
and shared-knowledge verification queue. Learning progress and software
improvement tasks are labelled separately.

## Modules 4–7 — autonomous coding (by design, outside the app)
The app must never rewrite/deploy itself. The controlled path is:
1. Eval report identifies a recurring weakness (evidence-backed, ≥2 events).
2. `POST /api/eval/session` creates an `improvement_tasks` proposal.
3. An admin approves/rejects it in the Developer Console (human approval gate).
4. A developer (human or external coding agent, e.g. OpenCode) implements it
   in an isolated git branch/worktree with no production secrets, runs
   `tests/intelligence.test.mjs`, `tests/learning.test.mjs`,
   `tests/learning.integration.test.mjs` and `backend` smoke tests.
5. Normal release process ships it; rollback = git revert + previous build.
No endpoint in this codebase edits source files, deploys, or touches auth,
billing, security or permission code automatically. Production, auth,
billing, security and permission changes always require the existing admin
paths (`requireAdmin`, plan/payment verification).

## Tests
- `node --test tests/learning.test.mjs` — pure classifier/extractor/ranker/conflicts (7 tests).
- `node --test tests/learning.integration.test.mjs` — real backend on temp SQLite: teach, sensitive rejection, correction supersession, shared privacy until admin verification, feedback→knowledge, eval report/session/task approval, non-admin 403 (5 tests).
- `node --test tests/intelligence.test.mjs` and backend `npm test` smoke check still pass.

## Roadmap (next increments, in order)
1. Embeddings retrieval behind `/api/knowledge/relevant` (provider-configured embedding model; lexical fallback retained).
2. Generation-failure telemetry into `feedback_events` (kind `report_problem` auto-logged for proxy 5xx/quota errors with provider status, no user text stored beyond conversation/message ids).
3. Knowledge decay/review prompts: stale unverified items surfaced in the console after N days.
4. Scheduled-task execution (existing `scheduled_tasks` are inert) feeding the same eval session when due.
