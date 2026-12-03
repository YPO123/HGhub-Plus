#!/bin/bash
# Requires ffmpeg + ffprobe with raw H.264 input, sine source, AAC encoding and HLS muxing.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
ffmpeg="${FFMPEG:-ffmpeg}"
ffprobe="${FFPROBE:-ffprobe}"
out="$root/.duo-tools/ffmpeg/macosx"
work="$(mktemp -d "${TMPDIR:-/tmp}/hghub-remux.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
/usr/bin/python3 "$root/scripts/make-hls-h264-fixture.py" "$work/source.h264"
"$root/scripts/build-ios-hls-remux.sh" macosx

cat > "$work/check.c" <<'C'
#include <libavutil/error.h>
#include <stdio.h>
int HGHlsRemux(const char *, const char *);
int main(int argc, char **argv) {
  if (argc != 3) return 2;
  int ret = HGHlsRemux(argv[1], argv[2]);
  if (ret >= 0) return 0;
  char error[AV_ERROR_MAX_STRING_SIZE];
  av_strerror(ret, error, sizeof(error));
  fprintf(stderr, "HGHlsRemux: %s (%d)\n", error, ret);
  return 1;
}
C

xcrun --sdk macosx clang -target arm64-apple-macos15.0 -I"$out/include" \
  "$work/check.c" "$root/DuoSimulator/HGHlsRemux.c" \
  "$out/lib/libavformat.a" "$out/lib/libavcodec.a" "$out/lib/libavutil.a" \
  -framework CoreFoundation -framework Security -framework VideoToolbox -framework CoreMedia -framework CoreVideo -lz -liconv \
  -o "$work/remux"

for type in mpegts fmp4; do
  dir="$work/$type"
  mkdir -p "$dir"
  case "$type" in
    mpegts) suffix=ts;;
    fmp4) suffix=mp4;;
  esac
  (
    cd "$dir"
    "$ffmpeg" -hide_banner -loglevel error -f h264 -r 24 -i "$work/source.h264" \
      -f lavfi -i sine=frequency=440:sample_rate=48000 -t 3 \
      -c:v copy -c:a aac -b:a 96k \
      -f hls -hls_segment_type "$type" -hls_time 1 -hls_list_size 0 \
      -hls_segment_filename "segment-%d.$suffix" 0.m3u8
  )
  "$work/remux" "$dir/0.m3u8" "$work/$type.mp4"
  "$ffprobe" -v error -count_packets -show_streams -show_format -of json "$work/$type.mp4" > "$work/$type.json"
  /usr/bin/python3 - "$work/$type.json" "$work/$type.mp4" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    p = json.load(f)
video, audio = p["streams"]
assert video["codec_name"] == "h264" and int(video["nb_read_packets"]) == 72, video
assert audio["codec_name"] == "aac" and int(audio["nb_read_packets"]) >= 138, audio
assert 2.9 < float(p["format"]["duration"]) < 3.3, p["format"]
with open(sys.argv[2], "rb") as f:
    data = f.read()
assert 0 < data.find(b"moov") < data.find(b"mdat"), "faststart isn't enabled"
PY
  echo "$type: H.264 + AAC packets, duration and faststart verified"
done
