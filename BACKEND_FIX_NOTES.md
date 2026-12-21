# Backend startup fix

Fixed the malformed JavaScript string literals in `backend/server.js` in the safe non-destructive notebook schema upgrade block.

The SQL column definitions now use JavaScript template literals, preserving the SQLite default values (`organise`, empty string, and `[]`) without breaking JavaScript parsing.

Validation performed:
- `node --check backend/server.js`
- `node --check` on every `.js`, `.mjs`, and `.cjs` file in the project

To start the backend on Windows Git Bash:

```bash
cd backend
npm install
npm start
```

If dependencies are already installed, `npm install` can be skipped.
