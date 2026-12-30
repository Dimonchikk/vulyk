#!/bin/bash
# Перевіряє DMG на чистому Mac: встановлення, запуск без Node.js, аварійне закриття, вихід. Знімки екрана: build/mac-*.png
set -uo pipefail
cd "$(dirname "$0")/../.."
U=http://127.0.0.1:4317; A="/Applications/Вулик.app"; D="$HOME/Library/Application Support/Vulyk"
check() { if eval "$2"; then echo "ok: $1"; else echo "FAIL: $1"; screencapture -x build/mac-fail.png; exit 1; fi; }
up() { curl -fs -m 2 "$U/api/ping" | grep -q vulyk; }
waitfor() { for _ in $(seq 60); do if up; then [ "$1" = up ] && return 0; else [ "$1" = down ] && return 0; fi; sleep .5; done; return 1; }
pid() { pgrep -f "^$A/Contents/MacOS/Vulyk"; }
servers() { pgrep -f "^$A/Contents/Helpers/node" | wc -l | tr -d ' '; }
start() { env -i HOME="$HOME" USER="$USER" PATH=/usr/bin:/bin open "$A"; }
state() { curl -fs "$U/api/state"; }

check 'port is free' '! up'
hdiutil attach -quiet build/Vulyk-mac.dmg -mountpoint /tmp/vulyk-dmg
check 'app and Applications link are in the image' '[ -d "/tmp/vulyk-dmg/Вулик.app" ] && [ "$(readlink /tmp/vulyk-dmg/Програми)" = /Applications ]'
open /tmp/vulyk-dmg; sleep 5; screencapture -x build/mac-dmg.png
cp -R "/tmp/vulyk-dmg/Вулик.app" /Applications/
hdiutil detach -quiet /tmp/vulyk-dmg -force
check 'signature is intact' 'codesign --verify --strict --deep "$A"'
check 'works on Apple Silicon and Intel' 'for f in MacOS/Vulyk Helpers/node; do [ "$(lipo -archs "$A/Contents/$f" | tr " " "\n" | sort | xargs)" = "arm64 x86_64" ] || exit 1; done'

start
check 'started' 'waitfor up'
curl -fs -X POST -H "origin: $U" -H 'content-type: application/json' -d '{"brief":"Demo","demo":true}' "$U/api/tasks" >/dev/null
for _ in $(seq 60); do
  s=$(state); st=$(jq -r '.tasks[0].status' <<<"$s"); ask=$(jq -r '.tasks[0].ask.id // empty' <<<"$s"); id=$(jq -r '.tasks[0].id' <<<"$s")
  [ -n "$ask" ] && curl -fs -X POST -H "origin: $U" -H 'content-type: application/json' -d "{\"id\":\"$ask\",\"allow\":true}" "$U/api/tasks/$id/answer" >/dev/null
  [ "$st" = approval ] && break; sleep 1
done
check 'demo task finished' '[ "$st" = approval ]'
check 'data is kept outside the app' '[ -f "$D/tasks.json" ] && [ ! -e "$A/Contents/Resources/app/data" ]'
sleep 2; screencapture -x build/mac-app.png
folder() { curl -fs -m 10 -X POST -H "origin: $U" -H 'content-type: application/json' -d "$1" "$U/api/folders"; }
mkdir -p "$HOME/Vulyk test"
check 'folder window lists the home folder' 'folder "{\"browse\":true}" | jq -e ".path==\"$HOME\" and ([.dirs[].name]|index(\"Vulyk test\")!=null)" >/dev/null'
check 'folder is added' '[ "$(folder "{\"path\":\"$HOME/Vulyk test\"}" | jq -r .folder)" = "$HOME/Vulyk test" ]'
# Справжній Claude Code: завантаження, встановлення й відкриття входу без термінала
claude() { curl -fs -m 10 -X POST -H "origin: $U" -H 'content-type: application/json' -d "$1" "$U/api/claude" >/dev/null; }
check 'Claude Code is not here yet' '[ "$(state | jq .settings.claude.installed)" = false ]'
claude '{"connect":true}'
for _ in $(seq 240); do sleep 1; c=$(state | jq -c .connect); jq -e '.link or .error' <<<"$c" >/dev/null && break; done; echo "$c" | cut -c1-120
check 'Claude Code installs itself and opens the sign-in page' 'jq -e ".link|startswith(\"https://claude.ai/\")" <<<"$c" >/dev/null && [ -x "$HOME/.local/bin/claude" ]'
claude '{"cancel":true}'; for _ in $(seq 20); do sleep 1; [ "$(state | jq -r .connect.step)" = idle ] && break; done
check 'sign-in can be cancelled' '[ "$(state | jq -c "[.connect.step,.settings.claude.installed,.settings.ready]")" = "[\"idle\",true,false]" ]'
# Встановлювач Claude Code відмовляє (замість папки .local лежить файл): «Вулик» працює з власною копією
mv "$HOME/.local" "$HOME/.local-was"; touch "$HOME/.local"; claude '{}'
check 'usual Claude Code is gone' '[ "$(state | jq .settings.claude.installed)" = false ]'
claude '{"connect":true}'
for _ in $(seq 300); do sleep 1; c=$(state | jq -c .connect); jq -e '.link or .error' <<<"$c" >/dev/null && break; done; echo "$c" | cut -c1-120
tail -12 "$HOME/Library/Application Support/Vulyk/connect.log"
check 'refused install: own copy opens the sign-in page' 'jq -e ".link|startswith(\"https://claude.ai/\")" <<<"$c" >/dev/null'
claude '{"cancel":true}'; for _ in $(seq 20); do sleep 1; [ "$(state | jq -r .connect.step)" = idle ] && break; done
check 'own copy is used' '[ "$(state | jq -c "[.settings.claude.installed,.settings.claude.own]")" = "[true,true]" ]'
rm "$HOME/.local"; mv "$HOME/.local-was" "$HOME/.local"
start; sleep 2
check 'second start keeps one program' '[ "$(pid | wc -l | tr -d " ")" = 1 ] && [ "$(servers)" = 1 ]'

kill -9 "$(pid)"; sleep 1; old=$(pgrep -f "^$A/Contents/Helpers/node")
start; sleep 3
check 'recovers after a crash' 'waitfor up && [ "$(servers)" = 1 ] && [ "$(pgrep -f "^$A/Contents/Helpers/node")" != "$old" ]'
check 'tasks survive' '[ "$(state | jq ".tasks|length")" = 1 ]'
kill "$(pid)"
check 'quit stops the server' 'waitfor down && sleep 1 && [ "$(servers)" = 0 ]'

# Показувала чужий «Вулик», а його закрили: має запустити свій
VULYK_DATA=$(mktemp -d) node "$A/Contents/Resources/app/server.js" >/dev/null 2>&1 & other=$!
waitfor up; start; sleep 4
check 'shows a server that is already running' '[ "$(servers)" = 0 ] && [ "$(state | jq ".tasks|length")" = 0 ]'
kill $other; wait $other 2>/dev/null
check 'takes over when that server stops' 'sleep 3; waitfor up && [ "$(servers)" = 1 ] && [ "$(state | jq ".tasks|length")" = 1 ]'
sleep 12; pkill -9 -f "^$A/Contents/Helpers/node"
check 'restarts its own server' 'sleep 1; waitfor up && [ "$(servers)" = 1 ]'
page() { lsof +c 0 -nP -iTCP:4317 -sTCP:ESTABLISHED | grep -qi webkit; }
for _ in $(seq 20); do page && break; sleep .5; done
check 'the page reconnects' 'page'
sleep 1; screencapture -x build/mac-again.png
kill "$(pid)"
check 'quits cleanly again' 'waitfor down && sleep 1 && [ "$(servers)" = 0 ]'

# Кнопка «Оновити»: завантажує, замінює програму й відкриває знову
node test/fake-release.mjs "$PWD/build/Vulyk-mac.dmg" 4318 & release=$!
sleep 1; open --env VULYK_RELEASES=http://127.0.0.1:4318/ "$A"
check 'starts before the update' 'waitfor up'
update() { curl -fs -m 20 -X POST -H "origin: $U" -H 'content-type: application/json' -d "$1" "$U/api/update"; }
check 'new version is noticed' '[ "$(update "{\"check\":true}" | jq -r .version)" = 99.0.0 ]'
old=$(pid); was=$(stat -f %i "$A")
check 'update starts inside the app' '[ "$(update "{}")" = "{}" ]'
for _ in $(seq 90); do sleep 1; now=$(pid); [ -n "$now" ] && [ "$now" != "$old" ] && up && break; done
state | jq -c .update; ls -d "${TMPDIR:-/tmp}"/vulyk-update-* 2>/dev/null
check 'button replaces the app and opens it again' '[ -n "$(pid)" ] && [ "$(pid)" != "$old" ] && [ "$(stat -f %i "$A")" != "$was" ] && up'
check 'updated app is intact' 'codesign --verify --strict --deep "$A" && [ "$(servers)" = 1 ]'
check 'tasks survive the button update' '[ "$(state | jq ".tasks|length")" = 1 ]'
kill $release; sleep 1; screencapture -x build/mac-updated.png
kill "$(pid)"
check 'quits after the update' 'waitfor down'
