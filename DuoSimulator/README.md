# iPhone simulator build

Requirements: Apple silicon Mac, Xcode with an iOS Simulator (use the iOS 27.1 SDK or later to compile the Duo layout code), Node.js 22, pnpm, and Rust with the iOS simulator target.

Run from the checkout root. The Xcode project is already checked in; you do not need to regenerate it.

```sh
rustup target add aarch64-apple-ios-sim
pnpm install --frozen-lockfile
pnpm build
zsh scripts/build-ios-hls-remux.sh iphonesimulator
export CARGO_TARGET_DIR="$PWD/.duo-tools/target"
cargo build --manifest-path src-tauri/Cargo.toml --locked --target aarch64-apple-ios-sim --lib
xcrun simctl list devices booted
# Substitute the UUID of a booted iPhone simulator:
sim=YOUR_SIMULATOR_UUID
xcodebuild -project DuoSimulator/HGhubDuoSimulator.xcodeproj \
  -scheme HGhubDuoSimulator -configuration Debug \
  -destination "platform=iOS Simulator,id=$sim" -derivedDataPath .duo-tools/DerivedData build
xcrun simctl install "$sim" .duo-tools/DerivedData/Build/Products/Debug-iphonesimulator/HGhubDuoSimulator.app
xcrun simctl launch "$sim" com.hghub.player.duotest
```

Use Device Hub to switch the Duo simulator between its inner and outer displays. Simulator builds do not need a developer team or signing credentials. A separate ARM64 iPhoneOS build can be compiled with the aarch64-apple-ios Rust target and `zsh scripts/build-ios-hls-remux.sh iphoneos`. Installing it on an iPhone requires a compatible Apple Development signature and provisioning profile. App Store distribution is not configured. The conversion library is built locally from pinned [FFmpeg source](https://ffmpeg.org/releases/ffmpeg-7.1.6.tar.xz), in its LGPL configuration without GPL or nonfree parts. Its source and license notices are included in that upstream archive; prebuilt copies are not stored in this repository.
