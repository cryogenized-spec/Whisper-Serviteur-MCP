# Milestone 1 acceptance

- GitHub Actions builds an ARM64 debug APK and lint completes.
- On a physical Android device, import a multilingual GGML model (start with base or small quantized) and an unmodified M4A via Android's document picker.
- Verify a known short recording produces UTF-8, monotonic timestamps, accurate text and a TXT export.
- Repeat with a two-hour original recording; compare input size/hash before and after and verify coverage of beginning/middle/end, no missing windows, and no unexpected network traffic.
- Test screen off, cancel, insufficient storage, incorrect model, unsupported format, app process death and thermal behavior. Document measured real-time factor, peak memory, battery drain and temperature.
- Current preview uses contiguous 60-second in-memory PCM windows and a simple downsampler. It may lose words at boundaries or perform poorly for overlapping speech; validate against reference speech and implement context/overlap reconciliation before production.
- Current preview has no durable resume, recording UI, speaker diarization, Vulkan, model downloader, archive or MCP transport. Do not claim these are implemented.
- Keep real meeting recordings and transcripts out of this public repo; use licensed or synthetic test fixtures.
