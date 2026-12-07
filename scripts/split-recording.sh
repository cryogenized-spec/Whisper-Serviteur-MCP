#!/usr/bin/env bash
# Prepare long recordings as independently playable 20-minute M4A parts.
# This performs audio encoding only; speech recognition runs on Cloudflare.
set -euo pipefail
if [[ $# -lt 1 || $# -gt 2 ]]; then
  printf 'Usage: %s recording.m4a [output-directory]\n' "$0" >&2
  exit 2
fi
command -v ffmpeg >/dev/null || { echo 'ffmpeg is required on this computer' >&2; exit 1; }
input="$(realpath -- "$1")"
[[ -f "$input" ]] || { echo "Recording not found" >&2; exit 1; }
output="$input-whisper-parts"
if [[ $# == 2 ]]; then output="$2"; fi
mkdir -p -- "$output"
if compgen -G "$output/part-*.m4a" >/dev/null; then
  echo "The output directory already contains part files; choose another directory." >&2
  exit 1
fi
ffmpeg -hide_banner -nostdin -i "$input" -map 0:a:0 -vn \
  -ac 1 -ar 16000 -c:a aac -b:a 64000 \
  -f segment -segment_time 1200 -reset_timestamps 1 \
  "$output/part-%03d.m4a"
count="$(find "$output" -maxdepth 1 -type f -name 'part-*.m4a' | wc -l)"
echo "Created $count independently playable audio parts in: $output"
echo "Create a transcription job with part_count=$count; select all files from the folder."
