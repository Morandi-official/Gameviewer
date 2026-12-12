#!/usr/bin/env bash
# CI-only fixture. This APK never goes into the distribution directory.
set -euo pipefail
cd "$(dirname "$0")"
tools="$ANDROID_HOME/build-tools/${BUILD_TOOLS:-35.0.0}"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
dir=$(mktemp -d "$RUNNER_TEMP/hand.XXXXXXXX")
mkdir "$dir/classes" "$dir/dex"
"$tools/aapt2" link --manifest AndroidManifest.xml -I "$platform" -o "$dir/link.apk"
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options \
  -bootclasspath "$platform:$tools/core-lambda-stubs.jar" -d "$dir/classes" Hand.java
jar cf "$dir/classes.jar" -C "$dir/classes" .
"$tools/d8" --release --lib "$platform" --min-api 26 --output "$dir/dex" "$dir/classes.jar"
zip -qj "$dir/link.apk" "$dir"/dex/*.dex
"$tools/zipalign" -f 4 "$dir/link.apk" "$dir/align.apk"
"$tools/apksigner" sign --ks "$GV_KEYSTORE" --ks-pass env:GV_STORE_PASS --key-pass env:GV_STORE_PASS \
  --v4-signing-enabled false --out "$RUNNER_TEMP/hand.apk" "$dir/align.apk"
