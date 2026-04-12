#!/bin/zsh

set -euo pipefail

if [[ $# -lt 1 ]]; then
  print "Usage: scripts/normalize-media.sh <video-file>"
  exit 1
fi

INPUT="$1"

if [[ ! -f "$INPUT" ]]; then
  print "File not found: $INPUT"
  exit 1
fi

AUDIO_CODEC=$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$INPUT" | tr -d '\r')

if [[ -z "$AUDIO_CODEC" ]]; then
  print "No audio stream found in: $INPUT"
  exit 1
fi

case "$AUDIO_CODEC" in
  aac|mp3|opus|vorbis|flac|pcm_s16le|pcm_s24le|alac)
    print "Audio codec '$AUDIO_CODEC' is already browser-safe. No changes made."
    exit 0
    ;;
esac

DIRNAME=$(dirname "$INPUT")
STEM=$(basename "$INPUT")
EXT="${STEM##*.}"
STEM="${STEM%.*}"
OUTPUT="$DIRNAME/${STEM}.mp4"
TEMP_OUTPUT="$DIRNAME/.${STEM}.normalized.mp4"
BACKUP="$DIRNAME/${STEM}.original.$(date +%Y%m%d%H%M%S).$EXT.bak"

print "Normalizing '$INPUT'"
print "Detected audio codec: $AUDIO_CODEC"

ffmpeg -y -i "$INPUT" \
  -map 0:v:0 \
  -map '0:a:0?' \
  -map '0:s?' \
  -c:v copy \
  -c:a aac \
  -ac 2 \
  -b:a 192k \
  -c:s mov_text \
  -movflags +faststart \
  "$TEMP_OUTPUT"

mv "$INPUT" "$BACKUP"
mv "$TEMP_OUTPUT" "$OUTPUT"

print "Created: $OUTPUT"
print "Backup:  $BACKUP"
