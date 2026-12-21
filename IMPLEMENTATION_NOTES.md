# LIX chat experience update

## Included in this mobile project
- Chat requests now ask for streaming responses and parse OpenAI-compatible Server-Sent Events (SSE) when the backend returns `text/event-stream`.
- Assistant text is updated progressively as SSE chunks arrive.
- If the backend returns ordinary JSON or buffers the response, the app transparently displays the completed response instead.
- Existing cancellation remains connected to the request AbortController.
- Assistant chat messages now expose copy, reply and regenerate actions through the existing message-action component.
- The existing rich message renderer continues to support headings, paragraphs, lists and fenced code with basic syntax colouring.
- Image generation retains a bounded 150-second deadline, cancellation, model fallback and a visible generation placeholder. The app surfaces a failure instead of leaving the loading state active indefinitely.

## Backend requirement for true streaming
The mobile client cannot force progressive output if the LIX proxy buffers upstream responses. For true streaming, the backend route `/api/ai?target=gen&path=...` must:
1. Forward `stream: true` to the upstream chat-completions endpoint.
2. Return the upstream `text/event-stream` content type.
3. Stream chunks to the mobile client as they arrive (do not call `response.json()` or buffer the full body).
4. Preserve cancellation when the client disconnects.

If the backend does not support SSE passthrough, LIX safely falls back to its existing JSON response path. The backend source was not included in this project archive, so server-side streaming could not be implemented or verified here.

## Not included / integration-dependent
- Real DOCX/PDF/XLSX/PPTX generation needs a document-generation service or native file-generation libraries and download endpoints.
- Canva and Figma file creation requires authenticated integrations; this mobile client alone cannot create real files in those services.
- Web search, deep research, project spaces, conversation search and editable long-term memory require backend APIs and storage not present in this mobile project.
- Voice interruption and live transcription depend on the installed speech-recognition and speech synthesis modules and device support.
