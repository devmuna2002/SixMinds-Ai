# LIX — Blubrands AI mobile app (React Native + Expo)

A React Native / Expo port of the mockup: lavender home with action cards,
the animated “Speaking to LIX” voice orb, and chat with voice replies,
regenerate/like/copy, image tiles and a message composer.

**It uses our existing AI system, unchanged** — the Blubrands backend in
`../server.js`. Nothing new was added server-side:

| Feature | Calls (same as the website) |
|---|---|
| Sign in / create account | `POST /api/auth/login`, `/api/auth/register` |
| Session + daily usage | `GET /api/auth/me`, `/api/usage` (`X-Auth-Token`) |
| Chat / summarise / ideas | `POST /api/ai?target=gen&path=/v1/chat/completions` — model `openai/gpt-6.2-sol`, fallback `target=text /openai` (`openai-fast`) |
| Create image | `GET /api/ai?target=gen&path=/image/<prompt>?model=…` — same task-routed models (Nano Banana 3 default, GPT Image 2, Seedream, Ideogram, FLUX…) |
| Edit a photo | `POST /api/ai?target=gen&path=/v1/images/edits` (FLUX Kontext Pro) |
| Limits | Starter 30 chats / 8 images / day, Paid 600 / 150 — enforced by the server (429 + Pro sheet) |

## Run it

1. **Start our backend** (in the parent folder):

   ```bash
   node server.js        # http://localhost:3001
   ```

2. **Start the app** (in this folder):

   ```bash
   npm install
   npx expo start
   ```

   Scan the QR code with Expo Go (SDK 58), or press `a` / `i` for an emulator.

3. **Server address — automatic.** You never type it:
   - On start, LIX tries the address it used last time and the one Expo
     reports for your computer. If neither answers, it **scans your Wi-Fi**
     (the phone's /24 network, port 3001) and remembers where the server was found.
   - It re-checks whenever the app returns to the foreground, the Wi-Fi
     changes, or a request fails — then retries that request by itself.
   - The status under the chat title shows it: green = connected,
     yellow = finding server…, red = offline (tap to retry).
   - Settings → **Find server automatically** forces a new search. The
     "Manual address" box is optional and only for forcing one address.
   - Published app with a hosted server: put its HTTPS address in
     `app.json` → `expo.extra.apiUrl` (no scanning happens for https).

   **Your computer must allow it:**
   - `server.js` must listen on all interfaces: `listen(3001, '0.0.0.0')`
     (not just `127.0.0.1`).
   - Phone and PC on the same Wi-Fi (no VPN, no guest network / client isolation).
   - Allow Node.js through the PC firewall (private networks).
   - iOS asks once for **Local Network** access — tap Allow, or LIX can't scan.
   - Expo tunnel mode doesn't expose port 3001 — use LAN mode.

4. Sign in with your existing Blubrands account (or create one) — generation
   is locked until you do, exactly like the website.

## Voice notes

- The voice screen uses `expo-speech-recognition` when the native module is
  present (included in Expo Go SDK 58; a dev build is used automatically by
  `npx expo run:android` / `run:ios`). If it isn't available, the orb still
  animates and the transcript box is editable — your keyboard's mic
  dictation works there too.
- Tapping ▶ on any LIX reply reads it aloud (`expo-speech`).

## Extras

- The app's built-in studio keys are used automatically, with the same
  rotation the website uses — no key entry anywhere.
- History, settings and your session persist on-device
  (AsyncStorage / SecureStore).

## Third-party connections

See `CONNECTORS_SETUP.md` for setting up OAuth connections for Figma, Canva, Google Drive, GitHub, Notion, Slack, Microsoft 365, Linear, Dropbox and Asana. OAuth credentials must be configured on the backend; do not place provider secrets in the Expo app.
