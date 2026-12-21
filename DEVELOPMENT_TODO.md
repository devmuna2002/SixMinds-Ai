# 6Minds — Comprehensive App Development To-Do List

**One AI workspace. Six minds. Unlimited possibilities.**  
Central AI engine: **GPT-6 Luna** · Business model: **Free + Paid subscriptions** · Initial market: **Zimbabwe, Africa and international customers**

Updated in **v37** (December 2026): Phase 1 backend foundation implemented in `backend/server.js`, `backend/.env.example`, and `backend/tests/smoke-check.js`.

Updated in **v39**: Paynow payments secured and completed end to end (verified webhook, status check, plan expiry), new accounts start on Free, upgrade sheet driven by `/api/plans`.

---

## 1. AI Engine & Backend (Critical Priority)

### GPT-6 Luna Integration
- [x] Route primary text-model requests to GPT-6 Luna when `OPENAI_API_KEY` is configured (with safe fallback to Pollinations).
- [x] Configure the official GPT-6 Luna API model ID (`LUNA_MODEL=gpt-6-luna`).
- [x] Centralise all AI requests through the backend (`/api/ai`).
- [x] Secure API keys in server-side environment variables (`backend/.env.example`).
- [x] Support streaming responses (SSE passthrough without buffering).
- [x] Implement request timeouts and cancellation (`AbortController`).
- [ ] Implement automatic retry logic with backoff for temporary upstream failures.
- [x] Add configurable maximum output tokens per subscription plan.
- [ ] Support conversation context window pruning and automatic history summarisation.
- [ ] Add structured output and function-calling wrappers where needed.
- [x] Track input, cached input and output tokens separately (`token_ledger` SQLite table).

### Backend Reliability
- [x] Central AI request proxy service (`proxyAI`).
- [x] Authentication middleware (`auth`) on protected endpoints.
- [ ] Complete input/schema validation across all uploaded file routes.
- [x] Rate limiting (`express-rate-limit` on `/api/auth` and `/api/ai`).
- [x] Request IDs (`X-Request-Id`) and structured JSON error responses.
- [x] Privacy-safe logging without exposing private prompts or API keys.
- [x] Enhanced health check (`/health`) reporting provider, kill-switch and budget status.
- [x] API provider error handling (502/503/504/429 with rollback on failed quota reserves).
- [ ] Add background job queue for long-running tasks.
- [ ] Add automated database backups and recovery procedures.
- [x] Add automated pricing/quota smoke test (`npm --prefix backend test`).

### AI Spending Controls
- [x] Central token-usage ledger (`token_ledger`).
- [x] Record usage per user, request, model, provider and feature (`X-6Minds-Feature`).
- [x] Calculate actual USD API cost after every request.
- [x] Set initial `$5.00` testing budget (`AI_GLOBAL_BUDGET_USD=5.00`).
- [x] Global spending ceiling and emergency kill switch (`AI_KILL_SWITCH` + `POST /api/admin/kill-switch`).
- [x] Daily and monthly user quotas per subscription tier.
- [x] Hard per-request output-token limits per subscription.
- [x] Prevent frontend model/quota overrides server-side.
- [x] Expose spend & token analytics via `GET /api/admin/overview`.
- [x] Record & log budget threshold alerts at **50%, 75%, 90% and 100%** (`budget_alerts`).

---

## 2. Chat Experience & Interface (Critical Priority)
- [ ] Polished welcome screen with personalised greeting
- [ ] Clean central conversation layout
- [ ] Floating rounded message composer
- [ ] Attachment, image, voice and tools controls
- [ ] Prompt suggestion cards on welcome screen
- [ ] Uncluttered model and capability indicators
- [ ] Animated typing and thinking indicators
- [ ] Streaming responses as they arrive (with zero duplicate messages)
- [ ] Responsive layout across mobile, tablet and desktop
- [ ] Dark and light themes
- [ ] Keyboard behaviour, scrolling & long-response performance
- [ ] Copy, regenerate, edit/resend, stop generation, retry and feedback controls
- [ ] Rename, pin, search, archive, delete and clear-all conversation history
- [ ] Preserve conversations cleanly after app restart

## 3. AI Capabilities & Workflow Modes
- [ ] Dedicated modes (Chat, Coding, Research, Documents, Writing, Business, Education, Data Analysis, Images, Voice, Development)
- [ ] Switch modes without losing conversation context
- [ ] Automatic task classification & tool routing with user permission
- [ ] Keep all text reasoning on GPT-6 Luna; route image gen & voice to compatible services
- [ ] Web search with source citations & clear capability-unavailable errors

## 4. Coding Workspace & File Generation (High Priority)
- [ ] Coding workspace with project file explorer & multi-file support
- [ ] Syntax highlighting, copy, edit, download and ZIP project export
- [ ] HTML live preview & sandboxed JavaScript preview
- [ ] Project-level instructions, upload existing projects & file-change summary
- [ ] Version history, restore, validation & isolated build/terminal execution
- [ ] GitHub import/export and deployment guidance

## 5. File & Document Management
- [ ] Upload & read PDF, Word, Excel/CSV, PowerPoint and images (multi-file + drag-and-drop)
- [ ] Size validation, upload progress & document previews
- [ ] Generate downloadable PDF, Word, Excel, PowerPoint and CSV files
- [ ] Generated-file history, secure storage & user-controlled deletion

## 6. Image & Creative Tools (High Priority)
- [ ] Image generation & editing UI with prompt enhancement via GPT-6 Luna
- [ ] Aspect-ratio, quality, variations, reference image & transparent background options
- [ ] Generation progress, cancellation, history, download, credits & retry handling

## 7. Accounts, Authentication & Security
- [x] Email registration, login, logout & hashed sessions (`bcryptjs` + SHA-256 tokens)
- [ ] Email verification, forgot password, password reset & Google sign-in
- [ ] Account deletion, device/session history & role-based permissions
- [ ] Encrypted secrets, audit logs, privacy policy, terms of service & data export

## 8. Subscriptions & Monetisation (Critical Priority)
- [x] Aligned plan catalog (`Free $0`, `Starter $4.99`, `Pro $9.99`, `Premium $19.99`) with annual pricing (`$49.90`, `$99.90`, `$199.90`)
- [x] Paynow payment initiation (EcoCash, OneMoney, InnBucks, card) with hash-verified Paynow replies
- [x] Backend payment verification: signed webhook, confirmed by polling Paynow, amount must match the package price
- [x] Subscription activation only after verified payment; client can never set its own plan
- [x] Monthly subscriptions: 30-day access, renewal adds time, expired plans fall back to Free, downgrades blocked while a higher plan is active
- [x] Usage quotas, token allowances and storage limits follow the active plan (new accounts start on Free)
- [ ] Annual subscriptions, billing page, invoices & transaction history, automatic renewal reminders, refund handling, admin subscription management
- [ ] Add-on credit pack purchases & EcoCash / international card onboarding

## 9. Third-Party Integrations (High Priority)
- [x] Backend OAuth connector framework (Figma, Canva, Google, GitHub, Notion, Slack, Microsoft 365, Dropbox, Linear, Asana, custom MCP)
- [ ] Token refresh, permission consent UI & end-to-end tool execution actions

## 10. User Settings & Preferences
- [ ] Profile, appearance, language, notification & privacy settings
- [ ] Connected apps, subscription management, usage/token dashboard & data export
- [ ] Keep technical server diagnostics out of ordinary user settings

## 11. Admin Dashboard (Critical Priority)
- [x] Protected admin API endpoints (`/api/admin/overview`, `/api/admin/alerts`, `/api/admin/kill-switch`)
- [ ] Build visual Admin UI covering users, financials, AI usage & platform health

## 12. Marketing & Growth Features
- [ ] Referral programme, tracking & reward credits (~$0.009 max model cost per verified referral)
- [ ] Campus ambassador programme, promo codes & free-trial config
- [ ] Landing page, SEO metadata, docs, tutorials, demos & conversion/churn analytics

## 13. Quality Assurance & Launch Preparation
- [ ] Full E2E test pass: auth, streaming, cancellation, files, images, voice & low-bandwidth mobile
- [ ] Verify payment webhooks, expired subscriptions, quotas, kill switch & backups
- [ ] Security review, load testing, support playbooks & controlled beta launch

## 14–16. Implementation Order, First 30 Days & Success Metrics
1. **Phase 1 — Foundation (Current):** GPT-6 Luna, backend, auth, DB, token ledger, spending controls & reliable chat.
2. **Phase 2 — Core Product:** Chat UI, coding workspace, file uploads, document generation, image workflows & voice.
3. **Phase 3 — Monetisation:** Free quotas, Starter, Pro, Premium, payment verification & billing dashboard.
4. **Phase 4 — Integrations:** GitHub, Figma, Canva, Google Drive, Notion, Slack & MCP.
5. **Phase 5 — Business Operations:** Admin dashboard, analytics, cost controls, monitoring & security.
6. **Phase 6 — Growth:** Landing page, referrals, campus ambassadors, content marketing & international expansion.

**First 90-day / beta targets:** 100 beta registrations · 50+ MAU · 10–20 first paying customers · 99% chat success rate · 5% free-to-paid conversion · 30%+ 30-day retention · API spending within budget · 60%+ gross margin.
