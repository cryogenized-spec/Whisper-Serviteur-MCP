# Whisper Serviteur MCP

Android-first offline meeting transcription. Import an original M4A or other supported audio file and a multilingual whisper.cpp GGML model. The original remains read-only; inference uses bounded in-memory PCM windows.

## Build

Android SDK 35, NDK 27.0.12077973, CMake 3.22.1, JDK 17 and Gradle 8.9. Run `gradle :app:assembleDebug`. CI is intended to build ARM64 debug APKs. The app is an unvalidated preview; see [acceptance criteria](docs/ACCEPTANCE.md).

## Use

Install the debug APK on an ARM64 Android device. Obtain a compatible multilingual GGML model from the official [whisper.cpp model repository](https://huggingface.co/ggerganov/whisper.cpp), select it in the app, select an original audio file, then start transcription. Export text when complete. No network permission is requested.

## Roadmap

Device validation, robust resume, recording, archive, speaker diarization, hardware acceleration and authenticated MCP access. Do not commit meeting audio, transcripts, credentials, signing keys or model weights to this public repository.
