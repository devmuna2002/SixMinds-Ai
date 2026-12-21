# SixMinds third-party connections

SixMinds now includes a connector directory in Settings. The backend implements per-user OAuth authorization, callback handling, encrypted token storage, disconnect, and a custom HTTPS MCP server registry.

## Configure OAuth providers

1. Deploy the backend to a public HTTPS URL. OAuth providers cannot call a localhost callback.
2. Generate a 32-byte encryption key: `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`.
3. Set `PUBLIC_BASE_URL`, `CONNECTOR_REDIRECT_URI`, and `CONNECTOR_ENCRYPTION_KEY` in backend environment.
4. Create OAuth apps in each provider's developer console. Set the redirect URL exactly to `https://YOUR_API_HOST/api/connectors/oauth/callback`.
5. Add that provider's client ID and secret to the matching environment variables in `.env`. Restart backend.
6. Open SixMinds → Settings → Connected apps → Connect. The user authorizes in the provider's own browser page and returns to SixMinds.

Supported OAuth directory entries: Figma, Canva, Google Drive, GitHub, Notion, Slack, Microsoft 365, Linear, Dropbox and Asana. Each provider must be configured independently; unconfigured entries are visibly disabled.

## Security

- OAuth client secrets remain on the backend.
- OAuth tokens are encrypted at rest with AES-256-GCM. Keep `CONNECTOR_ENCRYPTION_KEY` private and back it up securely. Losing it makes stored tokens unreadable.
- OAuth permissions are limited by the scopes configured in `server.js`; users can disconnect an account in Settings.
- Use HTTPS and a persistent database volume in production.

## Important current limitation

This release implements account linking and secure token storage, plus a custom MCP server URL registry. It does not yet execute third-party tools inside chat. That requires an MCP client/tool orchestration layer and provider-specific tool adapters. A saved custom MCP URL is not represented as fully connected until MCP handshake/authentication is implemented.
