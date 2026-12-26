#!/bin/sh
# Builds the browser demo into docs/try, which GitHub Pages serves. Needs network access for npx.
set -e
cd "$(dirname "$0")/.."
npx --yes esbuild@0.28.2 demo/app.js --bundle --format=esm --target=es2022 --minify-syntax --legal-comments=linked --outfile=docs/try/app.js
cp src/public/onest.woff2 src/public/onest-LICENSE.txt src/public/icon.svg docs/try/
