# SixMinds AI backend

This project now includes a standalone Node.js backend in `backend/`. It implements the API routes the Expo app already calls, so you no longer need the missing parent `server.js`.

## What it provides

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- `GET /api/usage`
- `GET|POST /api/ai?target=gen&path=...` for chat, streaming, image generation, image editing and model listing
- `GET /health`
- SQLite account/session/usage storage
- Password hashing, opaque expiring sessions, per-account daily limits, rate limiting and bounded upstream requests
- Server-side Pollinations API key; the secret is not bundled in the mobile app

## 1. Get a Pollinations secret key

Create a server-side secret key at [Pollinations](https://enter.pollinations.ai). Use an `sk_...` secret key, not a `pk_...` app key. Do not put this secret in the Expo app or commit it to Git.

## 2. Start the backend locally

Use Node.js 20 or newer.

```bash
cd backend
npm install
```

Copy `backend/.env.example` to `backend/.env`, then set `POLLINATIONS_API_KEY` to your secret key.

```bash
npm start
```

The API listens on `http://0.0.0.0:3001`. Check it with `http://localhost:3001/health`.

The SQLite database is created automatically at `backend/data/SixMinds.sqlite`. Back it up regularly. Do not delete it if you want to preserve user accounts and usage records.

## 3. Connect the Expo app

For a physical phone on the same Wi-Fi as your development computer, the app can auto-detect the backend on port 3001. If needed, create `SixMinds-ai/.env`:

```env
EXPO_PUBLIC_API_URL=http://YOUR_COMPUTER_LAN_IP:3001
```

For a hosted backend, use its HTTPS URL instead:

```env
EXPO_PUBLIC_API_URL=https://api.your-domain.com
```

Restart Expo after changing `.env`:

```bash
npx expo start --clear
```

## 4. Deploying

Deploy the `backend/` directory as a persistent Node.js service (for example, Render, Railway, Fly.io or a VPS). Configure these environment variables in the hosting dashboard:

- `POLLINATIONS_API_KEY` (required)
- `PORT` (provided automatically by most hosts)
- `DB_FILE` (point to a persistent disk path, e.g. `/var/data/SixMinds.sqlite`)
- `STARTER_CHAT_LIMIT`, `STARTER_IMAGE_LIMIT`, `PRO_CHAT_LIMIT`, `PRO_IMAGE_LIMIT` (optional)

Attach persistent storage for the SQLite database. If the host uses ephemeral filesystems, user accounts and usage data will be lost on redeploy/restart. For multiple backend instances, replace SQLite with a managed PostgreSQL database before scaling horizontally.

Then set the mobile app's `EXPO_PUBLIC_API_URL` to the deployed HTTPS URL and rebuild/restart the app.

## Notes and production checklist

- New registrations are Starter accounts. The included backend does not implement subscriptions or payment processing; changing a user's plan requires an admin/billing integration.
- Email verification, password reset, account deletion, admin tooling and payment/subscription management are not included yet.
- The app's old built-in provider keys have been removed. The backend uses `POLLINATIONS_API_KEY` from its private environment.
- The API currently allows cross-origin requests by default for mobile/web development. Set `CORS_ORIGIN` to an explicit comma-separated origin allowlist for a public web deployment.
- Use HTTPS in production. Keep `.env`, the SQLite database and backups private.
- Image generation can take several minutes depending on the selected model/provider. The backend streams the final image response and applies a configurable timeout (`IMAGE_TIMEOUT_MS`, default 180 seconds).


## Paynow payments

Routes (all under `/api/payments/paynow/`): `initiate` (starts a payment), `status/:reference` (the app checks this while the customer approves), `webhook` (Paynow's result URL) and `return` (where card payments send the browser). `GET /api/plans` lists the packages and prices.

How a plan is activated: the backend only trusts a message that carries a valid Paynow hash. A webhook is checked, then confirmed by asking Paynow for the transaction's status (an empty POST to its poll URL), and the amount must match the package price. Only then is the plan switched on for 30 days (`PAYNOW_PLAN_DAYS`); renewing the same plan adds time on top, and an expired plan falls back to Free automatically. Unsigned or wrongly signed webhooks are rejected with 401.

Setup:

1. Put `PAYNOW_INTEGRATION_ID` and `PAYNOW_INTEGRATION_KEY` in `backend/.env` (never in `.env.example`, which is meant to be shared). Enable the payment methods you offer (EcoCash, OneMoney, InnBucks, Visa/Mastercard) on the integration in your Paynow account.
2. Test mode: a new integration starts in test mode. Set `PAYNOW_AUTH_EMAIL` to your Paynow merchant login email and pay with Paynow's test numbers: `0771111111` succeeds, `0772222222` succeeds after a delay, `0773333333` is cancelled, `0774444444` has insufficient balance. Ask Paynow to set the integration live after a successful test.
3. For live payments set `PAYNOW_RESULT_URL` and `PAYNOW_RETURN_URL` to your public HTTPS API address. On localhost the app still confirms payments by checking Paynow every few seconds.

Guest (device-only) accounts must create a real account before paying, so a paid plan can never be lost with the phone. Older app builds that send `creator` / `studio` are mapped to Pro / Premium and charged the catalog price.
