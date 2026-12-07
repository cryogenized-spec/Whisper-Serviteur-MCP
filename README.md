# Whisper Serviteur MCP

Cloud-first meeting transcription service for ChatGPT/MCP. The phone is a client, not an inference host. No Android APK or laptop dependency is required for the primary workflow.

## Requirements
- Accept an original long M4A (first acceptance test: approximately 118 MB, 2h 01m 35s) as one logical recording. No manual splitting or compression; preserve original bytes and checksum. Automatic transport parts and temporary decoded inference windows may be used internally.
- Authenticated, private cloud uploads; durable asynchronous jobs, progress, timestamps, complete transcript export, retries and deletion.
- Remote MCP access for job management and transcript retrieval. Verify whether ChatGPT can pass original attachments to a custom connector; otherwise provide a secure mobile web upload interface.
- Prefer Cloudflare Workers AI Whisper Large V3 Turbo within available free allocation; investigate private R2 multipart/direct uploads, durable orchestration and format-aware decoding. Do not split encoded M4A at arbitrary byte offsets for inference. Evaluate portable cloud faster-whisper runtime if preprocessing or model limits prevent reliable processing. No paid plan changes without user authorization.
- Never publish private recordings, transcripts or credentials in this public GitHub repository.

## Status
Cloud-first direction established. Cloud deployment and end-to-end transcription are not implemented or verified yet. The earlier Android-local preview PR is superseded; retain its history without merging it into main.
