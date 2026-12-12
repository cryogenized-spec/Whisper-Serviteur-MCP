# Whisper Serviteur MCP

Cloudflare Workers AI speech transcription with a browser uploader and Streamable HTTP MCP endpoint.

Production MCP: https://whisper-serviteur-mcp.cryogenized.workers.dev/mcp
Production upload page: https://whisper-serviteur-mcp.cryogenized.workers.dev/
Isolated staging: https://whisper-serviteur-mcp-staging.cryogenized.workers.dev/

Cloudflare Whisper Large V3 Turbo runs the inference remotely; no Android APK or local AI model is required. Workers KV temporarily holds audio for 24 hours, and D1 stores transcripts under individual staff identities. User keys are SHA-256 hashed, with OAuth 2.0 public-client PKCE registration and 13 MCP tools. R2 is not used.

## Native ChatGPT attachments (v0.3.0)

Attach one recording (up to 25 MiB) directly in a ChatGPT conversation and request transcription using `transcribe_attachment`. The tool advertises `_meta["openai/fileParams"]` and accepts the host-provided `file` object containing `download_url`, `file_id`, and optional `mime_type` and `file_name`. The Worker retrieves the authorized private file URL, stores audio in existing temporary KV, and calls the same Whisper pipeline. An optional `job_id` resumes an owned single-file job awaiting upload. Completed jobs are returned without repeated inference. URLs are not persisted or returned by the new tool. HTTPS OpenAI file hosts and the exact Azure Blob storage hostname `oaisdmntprindiasocentral.blob.core.windows.net` observed in a native ChatGPT attachment handoff are allowed; other Azure storage accounts remain blocked; each redirect is revalidated and the existing byte limit is enforced. If a supported client provides a different legitimate download host, verify its provenance before expanding the allowlist.

After deployment, rescan the plugin's tools in ChatGPT if necessary. Test with a real audio attachment on Android and desktop: mocked transfer tests alone cannot prove the ChatGPT host injects audio file parameters. Existing browser upload and multipart paths remain available. The new native tool currently accepts one independently playable recording, not multipart archives.

## Recordings up to 25 MiB

Create a transcription with the create_transcription MCP tool, open the private upload link and select one audio recording. The browser uploads the original file and calls the Cloudflare Whisper service.

## Long recordings, v0.2.0

First use an audio encoder to split an oversized recording into 2 to 48 independently playable files. NEVER use arbitrary byte-slicing of M4A or MP3: individual slices are not playable audio. An optional Linux ffmpeg helper is at scripts/split-recording.sh; example: bash scripts/split-recording.sh ~/Recordings/meeting.m4a. This produces numbered 20-minute AAC/M4A parts at approximately 64 kbps (roughly 10 MB per 20-minute part). Audio transcoding is local, but speech recognition is always remote.

Call create_transcription with part_count equal to the actual number of parts, then select all numbered audio files in the private browser uploader. Audio parts are uploaded and transcribed sequentially, with status stored in D1, so the uploader can resume an interrupted job by selecting the same files before the upload capability expires. The complete job produces one combined text transcript. Timestamped segments retain per-part relative offsets and part_index; continuous WebVTT export is intentionally unavailable for multipart jobs to avoid inaccurate absolute timing.

Per-part size limit: 25 MiB. Multipart capability validity: 24 hours. Individual KV audio objects expire 24 hours after upload. Individual audio inference calls run synchronously and must be initiated by the browser or MCP tool; this is not an unattended scheduled/background pipeline.

## Deployment and migration

Use wrangler.jsonc, initialize a new D1 database with schema.sql, and bind the specified Workers AI, KV, and D1 resources. For existing databases, apply migrations/0002_job_chunks.sql before deploying the new Worker version. Never commit secrets, private audio or transcripts.

## Validation

GitHub Actions runs Node syntax checks and tests/worker.test.mjs, covering OAuth discovery, a mocked authorization-code PKCE exchange, the 13 MCP tools and a two-part upload/transcribe/merge path against mock D1/KV/AI bindings. External MCP OAuth sign-in, live Worker audio upload, real two-hour audio acceptance, mobile UX and end-to-end staff access are not yet proven by these mocks and must be tested before general rollout.
## Recover an interrupted or lost upload (v0.2.1)

The upload page remembers its private capability in `sessionStorage` for the current browser tab even after hiding the token from the address bar. If the tab is lost, open the service homepage, enter your **personal access key** and the unfinished **job ID**, and click **Recover an unfinished upload**. MCP clients can instead call `renew_upload_link` for that job. The recovery operation is owner-only, returns a fresh private upload URL valid for 24 hours, and revokes the previous URL. It does not recover audio that has already expired from KV; the 24-hour audio retention limit remains unchanged. Completed jobs cannot be renewed.

Never paste personal keys or private upload URLs into GitHub issues, CI logs or shared documents. Keep the URL fragment private.
