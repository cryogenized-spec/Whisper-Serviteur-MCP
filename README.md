# Whisper Serviteur MCP

Cloud-first, R2-free prototype. Original audio up to 25 MiB is uploaded intact using a private mobile web link, stored in Workers KV for 24 hours, transcribed with Workers AI Whisper Large V3 Turbo, and indexed in D1. Transcript data is isolated by staff identity. No audio/transcripts/keys in GitHub.

Endpoint: https://whisper-serviteur-mcp.cryogenized.workers.dev/mcp (OAuth public client registration and PKCE, stateless Streamable HTTP). Mobile web: https://whisper-serviteur-mcp.cryogenized.workers.dev/.

## Deployment
Initialize D1 with schema.sql and deploy via Wrangler using wrangler.jsonc. Generate a random private access key, store only its SHA-256 base64url hash in users (role admin). Provision staff via the admin MCP tool. Never commit keys.
## Scope
Prototype, not a production-audited OAuth server. Verify authorization, isolation, actual speech recognition, timestamps, file formats, refresh rotation and client compatibility before wide rollout. Model input limits may be lower than KV. Inference runs during a live HTTP request; retries are explicit. No speaker diarization or >25 MiB original-file ingestion yet. No arbitrary byte splitting of M4A. Two-hour acceptance test remains outstanding. R2 remains disabled.
