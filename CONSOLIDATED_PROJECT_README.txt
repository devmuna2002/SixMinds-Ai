6Minds Complete Project Package (v39)

v39: Paynow upgrade flow fixed and secured (see BACKEND_SETUP.md > Paynow payments); new accounts start on Free (20 messages, 3 images a day); plans expire; storage limits follow the plan.

6Minds Complete Project Package (v37)
=====================================

Updated from v36 with Phase 1 GPT-6 Luna Backend Foundation:
- GPT-6 Luna primary text-model routing in backend/server.js (OPENAI_API_KEY, LUNA_MODEL=gpt-6-luna)
- Separate image-provider routing (POLLINATIONS_API_KEY kept for images only)
- Central token_ledger SQLite table tracking input, cached input, output tokens & actual USD cost
- Global $5.00 testing budget ceiling (AI_GLOBAL_BUDGET_USD=5.00) & emergency kill switch
- Automatic budget threshold alerts (50%, 75%, 90%, 100%) stored in budget_alerts
- Aligned subscription catalog: Free ($0), Starter ($4.99), Pro ($9.99), Premium ($19.99) + annual pricing
  (legacy 'creator' and 'studio' plan IDs remain aliased for backward compatibility)
- Protected admin endpoints: GET /api/admin/overview, GET /api/admin/alerts, POST /api/admin/kill-switch
- Request IDs (X-Request-Id), enhanced /health status & backend/tests/smoke-check.js
- Full 16-section roadmap saved in DEVELOPMENT_TODO.md

Quick start:
  npm --prefix backend install
  npm --prefix backend test
  cp backend/.env.example backend/.env   # set OPENAI_API_KEY (server-side only)
  npm --prefix backend start
