#!/usr/bin/env bash
# Standalone Android build. Requires JDK 17+ and Android SDK platform / build-tools 35.
set -euo pipefail
cd "$(dirname "$0")/.."
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Set ANDROID_HOME}}"
tools="$sdk/build-tools/${BUILD_TOOLS:-35.0.0}"
platform="$sdk/platforms/android-35/android.jar"
if [[ -n ${JAVA_HOME:-} ]]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
: "${GV_KEYSTORE:?Set GV_KEYSTORE to PKCS12 signing file outside the repository}"
: "${GV_STORE_PASS:?Set GV_STORE_PASS to signing key password}"
out=dist/Gameviewer-Android.apk
mkdir -p build/android dist
dir=$(mktemp -d build/android/apk.XXXXXX)
mkdir -p "$dir"/{classes,gen,dex}
"$tools/aapt2" compile --dir android/res -o "$dir/res.zip"
"$tools/aapt2" link --manifest android/AndroidManifest.xml --java "$dir/gen" -I "$platform" \
  -A web -o "$dir/linked.apk" "$dir/res.zip"
find android/src "$dir/gen" -name '*.java' > "$dir/sources"
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$platform:$tools/core-lambda-stubs.jar" \
  -d "$dir/classes" @"$dir/sources"
jar cf "$dir/app.jar" -C "$dir/classes" .
"$tools/d8" --release --lib "$platform" --min-api 26 --output "$dir/dex" "$dir/app.jar"
zip -q -j "$dir/linked.apk" "$dir"/dex/*.dex
"$tools/zipalign" -f 4 "$dir/linked.apk" "$dir/aligned.apk"
"$tools/apksigner" sign --ks "$GV_KEYSTORE" --ks-pass env:GV_STORE_PASS --key-pass env:GV_STORE_PASS \
  --v4-signing-enabled false --out "$out" "$dir/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$out"
"$tools/zipalign" -c 4 "$out"
