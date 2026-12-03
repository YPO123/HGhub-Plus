#!/bin/zsh
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
platform="${1:-iphonesimulator}"
case "$platform" in
  iphonesimulator) triple=arm64-apple-ios15.0-simulator;;
  iphoneos) triple=arm64-apple-ios15.0;;
  macosx) triple=arm64-apple-macos15.0;;
  *) echo "Expected iphoneos, iphonesimulator or macosx" >&2; exit 2;;
esac
version=7.1.6
hash=d1406dea139dba8b99409d78222272fe25fe30cc5dad7e11c70874f45e4ed17f
cache="$root/.duo-tools"; tarball="$cache/downloads/ffmpeg-$version.tar.xz"
mkdir -p "$cache/downloads" "$cache/ffmpeg"
if [[ ! -f "$tarball" ]];then curl --proto '=https' -fLsS --retry 2 "https://ffmpeg.org/releases/ffmpeg-$version.tar.xz" -o "$tarball.tmp";mv "$tarball.tmp" "$tarball";fi
print "$hash  $tarball" | shasum -a 256 -c -
out="$cache/ffmpeg/$platform"
stamp=$(shasum -a 256 "$root/scripts/build-ios-hls-remux.sh" | cut -d' ' -f1)
if [[ -s "$out/lib/libavformat.a" && -s "$out/lib/libavutil.a" && -s "$out/lib/libavcodec.a" && -f "$out/build.stamp" ]] && [[ "$(cat "$out/build.stamp")" == "$stamp" ]];then exit 0;fi
src="$cache/ffmpeg/source-$platform"
mkdir -p "$src"
tar -xf "$tarball" -C "$src" --strip-components 1
cd "$src"
if [[ -f ffbuild/config.mak ]];then make distclean >/dev/null;fi
sdk=$(xcrun --sdk "$platform" --show-sdk-path)
cc="$(xcrun --sdk "$platform" --find clang)"
./configure --prefix="$out" --target-os=darwin --arch=aarch64 --enable-cross-compile \
 --cc="$cc" --extra-cflags="-target $triple -isysroot $sdk" --extra-ldflags="-target $triple -isysroot $sdk" \
 --disable-gpl --disable-nonfree --disable-autodetect --disable-network --disable-asm --disable-everything --disable-doc --disable-programs \
 --disable-avdevice --disable-avfilter --disable-swscale --disable-swresample --disable-shared --enable-static \
 --enable-protocol=file,crypto --enable-demuxer=hls,mpegts,mov,aac --enable-muxer=mp4 \
 --enable-decoder=h264,hevc,aac,ac3,eac3 --enable-parser=h264,hevc,aac,ac3 --enable-bsf=aac_adtstoasc,extract_extradata
make -j4
make install
print "$stamp" >"$out/build.stamp"
