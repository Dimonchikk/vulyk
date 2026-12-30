#!/bin/bash
# Збирає build/Vulyk-mac.dmg для Apple Silicon та Intel. Потрібні Xcode Command Line Tools, Node.js і dmgbuild (pip).
# Лише програма, без DMG: installer/mac/build.sh app
set -euo pipefail
cd "$(dirname "$0")/../.."
NODE=v24.24.0
version=$(node -p "require('./package.json').version")
app="build/Вулик.app"; c="$app/Contents"
rm -rf "$app" build/mac; mkdir -p "$c/MacOS" "$c/Helpers" "$c/Resources/app" build/mac

for arch in arm64 x64; do # офіційний Node.js, звірений із контрольною сумою
  f="node-$NODE-darwin-$arch.tar.gz"
  curl -fsSL -o "build/mac/$f" "https://nodejs.org/dist/$NODE/$f" &
done; wait
curl -fsSL -o build/mac/sums "https://nodejs.org/dist/$NODE/SHASUMS256.txt"
for arch in arm64 x64; do
  f="node-$NODE-darwin-$arch.tar.gz"
  (cd build/mac && grep " $f\$" sums | shasum -a 256 -c -)
  tar -xzf "build/mac/$f" -C build/mac "node-$NODE-darwin-$arch/bin/node" "node-$NODE-darwin-$arch/LICENSE"
done
lipo -create build/mac/node-$NODE-darwin-{arm64,x64}/bin/node -output "$c/Helpers/node"
cp "build/mac/node-$NODE-darwin-arm64/LICENSE" "$c/Resources/Node-LICENSE.txt"

for arch in arm64 x86_64; do xcrun swiftc -O -target $arch-apple-macos13.5 installer/mac/main.swift -o build/mac/Vulyk-$arch; done
lipo -create build/mac/Vulyk-{arm64,x86_64} -output "$c/MacOS/Vulyk"
sed "s/VERSION/$version/" installer/mac/Info.plist > "$c/Info.plist"
cp installer/mac/Vulyk.icns "$c/Resources/"

cp *.js package.json package-lock.json README.md "$c/Resources/app/"; cp -R public "$c/Resources/app/"
(cd "$c/Resources/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent)
find "$c/Resources/app/node_modules" -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete

codesign --force --sign - "$c/Helpers/node"
codesign --force --sign - "$app"
codesign --verify --strict --deep "$app"
[ "${1:-}" = app ] && exit
rm -f build/Vulyk-mac.dmg
python3 -m dmgbuild -s installer/mac/dmg.py "Вулик" build/Vulyk-mac.dmg
ls -lh build/Vulyk-mac.dmg
