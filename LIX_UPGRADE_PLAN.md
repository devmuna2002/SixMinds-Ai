# LIX / 6Minds Upgrade Plan (from LIX AI — NEXT-GENERATION specification)

Status tracked against the master spec. Implemented incrementally on the
existing architecture — no rebuild, auth/API/models/DB/history preserved.

## Existing architecture (inspected)
- **Frontend:** Expo/React Native single-shell app (`App.js` ~6.9k lines,
  `src/components.js`, `src/ai.js`). Screens: home, chat, voice, auth,
  settings, library, notebooks, customize, scheduled, business, plans.
- **Backend:** `backend/server.js` (Node/Express) — auth, usage limits,
  plans, AI proxy (`/api/ai?target=gen`), site-info fetch. Secrets server-side.
- **Intent/routing:** `autoConfigureRequest` in `src/ai.js` (image edit,
  image mode, follow-up tweaks, explicit image requests, picture-form
  auto-switch, detail-reply, confirmation, ambiguous-visual ask-first).
- **Context:** last 16 turns verbatim + older turns compressed to a
  transcript system message (`runGeneration` in `App.js`).
- **Images:** model router (`pickImageModel`) + 90–120s deadlines, PNG/JPG.

## Phase status
- **Phase 1 — Intelligence foundation ✅ DONE**
  - Intent engine exists and was strengthened: referential requests
    ("make the flier", "yes", "do it") now rebuild the brief from history
    (`designContextFromHistory`), so business topics survive follow-ups.
  - System instructions upgraded: intent-over-keywords, essential-vs-optional
    clarification (ask once, only for essential info; date/venue/contact are
    optional and NEVER block generation), execute-don't-describe, silent
    self-verification before delivery, live-information honesty rules
    (no fabricated rankings; official chart links for the user's country).
  - Flier detail-nagging removed entirely (`flyerDetailsToAsk` → `[]`,
    blocking prompt deleted from `App.js`).
  - Formal `classifyIntent()` now tags every request with
    intent/subtype/decision (ANSWER/ASK/EXECUTE/RESEARCH) + missing-optional
    list; RESEARCH routes to a live-honesty hint. Adaptive reasoning tiers
    (fast/standard/deep output budgets; Think = deep) wired into `chat()`.
    Self-evaluation guard (`evaluateReply`) wired into the chat flow.
    Also fixed latent bug: `getChatModel()` was called but never defined
    (streaming silently fell back to the JSON path).
- **Phase 2 — Memory 🟡 PARTIAL**
  - Short-term: conversation history + older-transcript compression ✅
  - Notebooks act as project memory (instructions + sources) ✅
  - Long-term client memory ✅: durable facts (projects, business,
    preferences, explicit "remember…") extracted from user messages,
    persisted on-device (`lix_memory_v1`), injected each turn so
    references like "its dashboard" resolve across sessions.
    Corrections replace outdated business/name facts (`mergeMemories`);
    relevance selection prioritises project memories for referential
    follow-ups (`selectRelevantMemories`). User controls: Settings →
    General → Memory lists saved facts with per-item delete + clear all.
  - Server-side vector memory / RAG: not yet (needs backend DB + embeddings)
- **Phase 3 — Reasoning ✅ DONE (prompt-level)**
  - **LIX Think mode** added (mode menu): plan → subtasks → verify → deliver,
    no hidden chain-of-thought exposed.
- **Phase 4 — Execution 🟡 PARTIAL**
  - Image generation, web fetch (`fetchSiteInfo` for referenced URLs),
    attachments, voice ✅. PDF/spreadsheet/code execution: not yet
    (needs sandboxed backend runners — must not be faked).
- **Phase 5 — Specialist agents 🟡 PARTIAL**
  - Encoded as system-prompt specialisms (researcher/developer/designer/
    analyst/writer/tutor/planner rules in `BASE_SYSTEM`) + image model
    routing. Separate agent processes not yet built.
  - `classifyIntent` now returns a `specialist` per request (all 16 spec
    categories) and App passes a specialist-focus hint into chat.
- **Phase 6 — Advanced capabilities 🟡 PARTIAL**
  - Voice input/output, image understanding via attachments ✅.
  - Developer workspace / autonomous workflows: future phases.
- **Phase 7 — Evaluation 🟡 PARTIAL**
  - Regression suites for router + flier style guide (27 assertions,
    run per-change). 100–300-case eval set + admin dashboard: future.
  - Repo evaluation suite `tests/intelligence.test.mjs` (170 assertions,
    per-category scoring): intent 45 cases incl. the behaviour-guide
    examples, specialists, routing, memory extract/merge/select, tiers,
    eval guard, design dims/style, guide context extraction, verified
    math, destructive-action safety, brand-memory reuse.
    Run: `node tests/intelligence.test.mjs`. Model-quality scoring
    (live API) and admin dashboard remain future work.

## Design-intelligence additions (this round)
- Topic fidelity: zero religious elements unless explicitly faith/church;
  business palette priority over worship defaults.
- Soft thin strokes only — no heavy outlines.
- Density cap: max 4 information elements, one alignment axis, generous
  whitespace (headline 60% / subject 25% / info 15%).
- **BlueBrands brand intelligence:** whenever Bluebrands is the subject,
  sky-blue identity (vivid sky accent over deep navy + white, Bluebrands
  wordmark) is applied automatically — never a reinvented palette.
- Subtype sizes: business card landscape preset (1050×600) alongside
  square social (1080×1080) and A6 print.

## Universal Creation System — Phase 1 (this round)
- **Generation engines (backend, real libraries):** DOCX (`docx`), PDF
  (`pdfkit`), XLSX (`exceljs`), PPTX (`pptxgenjs`), ZIP (`jszip`, with
  path-traversal guard), HTML. Content is drafted by the configured chat
  model as structured JSON (`callChatJson`, one strict-JSON retry), then
  rendered, **validated** (PDF header; OOXML parts via JSZip; size floor)
  and stored per-user under `backend/storage/generated/<userId>/`.
- **Artifact manager:** `generation_jobs` + `artifacts` tables (SQLite),
  `POST /api/generate/:kind`, `GET /api/artifacts`,
  `GET /api/artifacts/:id/download` + `DELETE` — all authenticated and
  owner-scoped (cross-user download/delete verified 404 live).
- **Usage (Phase 1 interim):** one `chat` unit reserved per generation,
  refunded on failure; output tokens clamped to the plan cap — so large
  ZIP projects need Starter+ (or a raised env cap). Proper per-format
  `generation_usage` quotas are Phase 5.
- **Client:** creation intents (document/pdf/spreadsheet/presentation/zip)
  route to `file_generate`; artifact cards render inline in chat with
  format/size/validated status and an authenticated Download → device
  share flow; + menu gained Create rows (DOCX/PDF/Excel/PowerPoint/ZIP).
- **Live-verified:** CV DOCX (9.6 KB, validated), PDF report (7 KB),
  café budget XLSX (7.5 KB), marketing PPTX (92 KB), project ZIP —
  all downloadable with correct signatures. Evaluation suite 213/213.
- **Phase 2a — Visual intelligence + file understanding (this round) ✅**
  - Diagram engine: flowchart/ER/mind-map structured JSON → deterministic
    SVG (layered layout, labelled arrows, legends via labels), validated.
  - Chart engine: bar/line/pie data → deterministic SVG with axes,
    value labels and data notes (user-supplied numbers honoured).
  - File understanding: `POST /api/files/extract` (auth, 12 MB cap) reads
    DOCX (mammoth), PDF (pdf-parse), XLSX (exceljs), PPTX (slide text),
    ZIP (entry list + small text files), CSV/text/code — unsupported types
    return a meaningful 415. Client: document picker (expo-document-picker)
    in the + sheet Files tile, extracted text persisted on the message so
    follow-ups keep document context. Live-verified on real artifacts:
  DOCX/PDF/XLSX/ZIP extraction, diagram + chart SVG generation.
- **Not yet (Phases 2b–5, honestly pending):** Mermaid/Graphviz rendering
  alternatives + PNG export, charts from uploaded spreadsheets (data is
  extracted; chart-from-file orchestration next), HTML preview sandbox +
  code execution workspace, Visual Speaking mode, interactive simulations,
  background job queue (endpoints are synchronous), artifact
  revision/versioning UI, file library screen, per-format quotas.

## LIX Edu — African Curriculum Intelligence (Phase 1 pilot, this round)
- **Curriculum registry (backend SQLite):** `edu_countries` (10 African
  frameworks seeded, verification_status `unverified`), `edu_topics`
  (Zimbabwe pilot: Grade 5 Mathematics ×8 + Grade 4 Science water cycle,
  all `provisional` with source/version/authority fields),
  `edu_resources` audit rows per generation. `GET /api/edu/curricula`
  serves countries/levels/grades/subjects/topics.
- **Honesty rule enforced:** nothing is marked verified until an official
  syllabus is ingested + human-approved (ingestion pipeline is next);
  every generation carries `qa.verificationStatus` + provisional warnings.
- **Teacher resource engines** (`POST /api/edu/...`): scheme of work
  (exact week count, weekly table, approval fields), lesson plans
  (staged table), examinations (**marks-sum validated server-side**,
  regeneration on mismatch, separate marking guide DOCX+PDF, never
  labelled official), revision packs, textbooks, worksheets — each
  delivered as validated DOCX + PDF artifact pairs reusing the Phase 1
  document builders and artifact manager (owner-scoped downloads).
- **Teacher Studio UI:** drawer + view with curriculum selector chips
  (country/level/grade/subject/term/weeks), on-file topics preview, and
  six resource tiles that send fully-specified prompts into chat
  (`edu_generate` routing with extracted country/grade/subject/term/
  weeks/duration/marks context).
- **Live-verified:** curricula registry (10 countries, 8 Grade-5 Maths
  topics), 12-week scheme DOCX+PDF, Grade 4 Science lesson plan,
  30-mark exam + marking guide (marks validated). Suite 227/227.
- **Pending:** official syllabus ingestion + OCR pipeline + human review
  workflow, scheme-book reference-layout matching, question bank,
  assessment analytics, class management, coverage checker UI,
  other-country topic seeding, multilingual resources.

## UI additions (this round)
- Chat top bar: transparent with dark→transparent fade gradient; capsule
  transparent. Text input pill fully transparent.
- Generation skeleton sized to the actual flier aspect (square/A6) with a
  live percentage + stage label underneath.
- Edge-swipe (left 24px strip) opens the side-panel drawer on chat/home.
