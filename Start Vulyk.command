#!/bin/bash
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Потрібен Node.js 20 або новіший: https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install --omit=dev || exit 1
exec node server.js --open
