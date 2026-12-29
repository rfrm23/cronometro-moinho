#!/bin/sh
# Uso: ferramentas/versao.sh 0.1.1
set -e
[ -n "$1" ] || { echo "uso: $0 X.Y.Z"; exit 1; }
cd "$(dirname "$0")/.."
sed -i -E "s/app\.js\?v=[0-9.]+/app.js?v=$1/" index.html
sed -i -E "s/dsp\.js\?v=[0-9.]+/dsp.js?v=$1/; s/^const VERSION = '[0-9.]+';/const VERSION = '$1';/" app.js
grep -n "?v=\|^const VERSION" index.html app.js
