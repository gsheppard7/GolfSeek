#!/bin/sh
# Engine parity against Python, then the app in the iPhone simulator. Pictures land in the folder given.
set -e
cd "$(dirname "$0")"
OUT="${1:-/tmp/golfseek-ios}"
DEVICE="${DEVICE:-iPhone 16 Pro}"
(cd GolfSeekCore && swift build -c release --quiet && .build/release/golfseek-bench \
  ../CoursePacks/sand-ridge ../Reference/sand-ridge-shots.json ../Reference/sand-ridge-caddie.json ../../players/default.json ../Reference/sand-ridge-putts.json ../Reference/sand-ridge-plans.json)
rm -rf "$OUT" && mkdir -p "$OUT"
xcodebuild test -quiet -project GolfSeek.xcodeproj -scheme GolfSeek -destination "platform=iOS Simulator,name=$DEVICE" \
  -derivedDataPath DerivedData -collect-test-diagnostics never -resultBundlePath "$OUT/result.xcresult"
xcrun xcresulttool export attachments --path "$OUT/result.xcresult" --output-path "$OUT/pictures"
echo "app tests passed on $DEVICE, pictures in $OUT/pictures"
