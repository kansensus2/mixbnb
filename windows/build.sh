#!/usr/bin/env bash
# Builds mixbnb-windows-x64.zip. Usage: windows/build.sh <node.exe> <Node LICENSE> <output folder>
# Needs Zig as the C compiler: pip install ziglang
# node.exe must carry a valid OpenJS Foundation signature. Check that before you build.
set -euo pipefail
exe=$(realpath "$1"); lic=$(realpath "$2"); out=$(realpath "$3")
root=$(realpath "$(dirname "$0")/.."); tmp=$(mktemp -d); d="$tmp/mixbnb"
mkdir -p "$d/app" "$d/runtime"
cp "$exe" "$d/runtime/node.exe"; cp "$lic" "$d/runtime/LICENSE.txt"
cp -r "$root/src" "$root/package.json" "$root/package-lock.json" "$root/LICENSE" "$root/windows/launcher.mjs" "$d/app/"
(cd "$d/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null)
# Not needed at run time: type declarations, source maps, TypeScript sources, CommonJS copies
find "$d/app/node_modules" -type f \( -name '*.map' -o -name '*.ts' -o -name '*.mts' -o -name '*.cts' \) -delete
rm -rf "$d"/app/node_modules/{viem,ox}/{_types,_cjs} "$d/app/node_modules/.bin"
find "$d/app/node_modules" -type d -empty -delete
(cd "$root/windows" && python3 -m ziglang rc /:auto-includes none /fo "$tmp/mixbnb.res" mixbnb.rc && python3 -m ziglang cc -target x86_64-windows-gnu -Os -s -municode -Wall -Wextra -Wl,--subsystem,windows mixbnb.c "$tmp/mixbnb.res" -luser32 -o "$d/mixbnb.exe")
for f in mixbnb-console.cmd bypass-check.cmd README.txt; do sed 's/\r$//; s/$/\r/' "$root/windows/$f" > "$d/$f"; done
rm -f "$out/mixbnb-windows-x64.zip"
(cd "$tmp" && zip -qr -9 "$out/mixbnb-windows-x64.zip" mixbnb)
echo "$d"
