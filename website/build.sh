#!/bin/bash
set -euo pipefail
out=.local/site
mkdir -p "$out/assets"
cp website/{index.html,site.css,site.js} "$out/"
cp website/assets/*.webp apps/web/src/{mark,wordmark}.svg "$out/assets/"
