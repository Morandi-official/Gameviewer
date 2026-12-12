#!/usr/bin/env bash
# Linux x64 cross-build. No system-wide .NET SDK or administrator rights required.
set -euo pipefail
cd "$(dirname "$0")/.."
export DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
cache=${GAMEVIEWER_WIN_CACHE:-"$PWD/build/windows/cache"}
mkdir -p "$cache" dist
cache=$(cd "$cache" && pwd)
tmp=$(mktemp -d "$cache/job.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT

download() {
    local name=$1 url=$2 hash=$3 alg=$4
    if [[ ! -f "$cache/$name" ]]; then
        curl -fsSL --proto '=https' --retry 3 "$url" -o "$tmp/$name"
        echo "$hash  $tmp/$name" | "$alg" --check --status
        mv "$tmp/$name" "$cache/$name"
    fi
    echo "$hash  $cache/$name" | "$alg" --check
}

nuget() {
    local name=$1 version=$2 hash=$3 pkg="$1.$2.nupkg"
    download "$pkg" "https://api.nuget.org/v3-flatcontainer/$name/$version/$pkg" "$hash" sha256sum
    unzip -q "$cache/$pkg" -d "$tmp/$name"
}

runtime=dotnet-runtime-8.0.34-linux-x64.tar.gz
download "$runtime" "https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.34/$runtime" \
    3949c533b04b0f2b8ed7f6a595409806857891de07eca5ff2795c3ffecc5c373c8977ce296ea1124cef0890f8afeb3365a3bb8514d11a91ba79adb5c47c27ddb sha512sum
mkdir "$tmp/dotnet"
tar -xzf "$cache/$runtime" -C "$tmp/dotnet"
nuget microsoft.net.compilers.toolset 4.11.0 \
    db165c75f0d0386d078d01448f96c93f8222320633e4fe828f5d1bf8c99b7d6f
nuget microsoft.netframework.referenceassemblies.net472 1.0.3 \
    ffa0a5570a39f911399164d0581ffddef99b5e3dfbaa5f220e5ce22969bcf57c
nuget microsoft.web.webview2 1.0.4370.26 \
    1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4

sdk="$tmp/microsoft.web.webview2"
fx="$tmp/microsoft.netframework.referenceassemblies.net472/build/.NETFramework/v4.7.2"
out="$tmp/out"
mkdir "$out"
cp "$sdk"/lib/net462/Microsoft.Web.WebView2.{Core,WinForms}.dll \
   "$sdk"/runtimes/win-x64/native/WebView2Loader.dll windows/Gameviewer.exe.config "$out"
cp "$sdk/LICENSE.txt" "$out/WebView2-LICENSE.txt"
cp "$sdk/NOTICE.txt" "$out/WebView2-NOTICE.txt"
if [[ -f LICENSE ]]; then cp LICENSE "$out/LICENSE.txt"; fi

for path in web/{index.html,app.js,engine.js}; do
    [[ -s "$path" ]] || { echo "Missing required asset $path" >&2; exit 1; }
done
resources=()
while IFS= read -r -d '' path; do
    resources+=("-resource:$path,$path")
done < <(find web -type f -print0 | LC_ALL=C sort -z)

"$tmp/dotnet/dotnet" "$tmp/microsoft.net.compilers.toolset/tasks/netcore/bincore/csc.dll" \
    -noconfig -nologo -nostdlib+ -optimize+ -deterministic+ -warnaserror+ -platform:x64 -target:winexe \
    -win32icon:art/icon.ico -win32manifest:windows/app.manifest -out:"$out/Gameviewer.exe" \
    -r:"$fx"/{mscorlib,System,System.Core,System.Drawing,System.Windows.Forms}.dll \
    -r:"$out"/Microsoft.Web.WebView2.{Core,WinForms}.dll "${resources[@]}" windows/Program.cs

# Stable timestamps and UTF-8 names for Explorer. A BOM helps older versions of Notepad.
python3 - "$out" <<'PY'
from pathlib import Path
from sys import argv
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
out = Path(argv[1])
guide = '使用说明.txt'
(out / guide).write_bytes(Path('windows', guide).read_text(encoding='utf-8').replace('\n','\r\n').encode('utf-8-sig'))
archive = Path('dist/Gameviewer-Windows-x64.zip')
with ZipFile(archive, 'w') as z:
    for f in sorted(out.iterdir()):
        z.writestr(ZipInfo(f.name), f.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
with ZipFile(archive) as z:
    assert z.testzip() is None
    exe = z.read('Gameviewer.exe')
    assert exe.startswith(b'MZ') and all(p.read_bytes() in exe for p in Path('web').rglob('*') if p.is_file())
print(archive)
PY
