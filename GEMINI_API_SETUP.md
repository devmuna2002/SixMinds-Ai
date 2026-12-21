# Gemini API configuration

- `GEMINI_API_KEY`: Google AI Studio API key, stored only in `backend/.env`.
- `GEMINI_CHAT_MODEL`: optional model override; defaults to `gemini-2.5-flash`.
- Authenticated route: `POST /api/ai?target=gemini&path=%2Fv1%2Fchat%2Fcompletions`.
- Request/response format: OpenAI-compatible chat completions.
- Gemini is currently chat-only. Pollinations remains the image provider.

Restart the backend after editing `.env` with `npm start`.
