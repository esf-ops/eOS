#!/usr/bin/env bash
# Builds the PHONE DEMO: partner portal at /, staff side at /staff/, all made-up data running in the browser.
# No backend, no database, no sign-ins, nothing sent. Output: app-dealer-portal/demo-dist
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/demo-dist"
rm -rf "$OUT"
VITE_DEMO_STANDALONE=1 npx vite build --outDir "$OUT" --emptyOutDir
(cd ../app-rewards-admin && VITE_DEMO_STANDALONE=1 DEMO_BASE=/staff/ npx vite build --outDir "$OUT/staff" --emptyOutDir)
cat > "$OUT/vercel.json" <<'JSON'
{
  "rewrites": [
    { "source": "/staff/((?!assets/).*)", "destination": "/staff/index.html" },
    { "source": "/((?!assets/|staff/|stone/|catalog/|rooms/|backgrounds/|esf-logo|favicon|icon-|apple-touch|robots|manifest|sw.js).*)", "destination": "/index.html" }
  ],
  "headers": [
    { "source": "/sw.js", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
    { "source": "/(.*)", "headers": [
      { "key": "X-Robots-Tag", "value": "noindex, nofollow" },
      { "key": "X-Frame-Options", "value": "DENY" },
      { "key": "X-Content-Type-Options", "value": "nosniff" },
      { "key": "Referrer-Policy", "value": "no-referrer" }
    ] }
  ]
}
JSON
echo "Phone demo built in $OUT"
