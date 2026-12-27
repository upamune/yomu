#!/bin/bash
set -euo pipefail
out=.local/site
mkdir -p "$out/assets"
cp website/{index.html,site.css,site.js} "$out/"
cp website/assets/book.webp apps/web/src/mark.svg prototype/images/ferry.jpg "$out/assets/"
# This page has a fixed paper background.
sed '/prefers-color-scheme/d' docs/yomu.svg >"$out/assets/yomu.svg"
