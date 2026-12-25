#!/usr/bin/env bash
set -euo pipefail
root=/opt/etf-watch
export PATH="$root/runtime/bin:$PATH"
work=$(pwd)
name=$(date +%Y%m%d%H%M%S)
release="$root/releases/$name"
test -e ./server.mjs && test -e ./cloud/etf-watch.service
npm ci --no-fund --no-audit --ignore-scripts --fetch-retries=1 --fetch-timeout=16000
node --check server.mjs
node --check web/alerts.js
node --check web/watchlist.js
node --check web/close.js
node --check web/security.js
node --check web/volume.js
node --check web/flow.js
node --check web/dividends.js
test -f node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs
node --check web/app.js
npm test
sudo -n install -d -m 755 "$release"
sudo -n cp -R web node_modules *.mjs pool.json holders.json package*.json "$release"
sudo -n chown -R root:root "$release"
sudo -n chmod -R go-w "$release"
for dir in data reports; do
  sudo -n ln -s "/var/lib/etf-watch/$dir" "$release/$dir"
done
if test -d ./seed; then
  for file in ./seed/*.json; do
    test -f "$file" || continue
    dest="/var/lib/etf-watch/data/$(basename "$file")"
    if ! sudo -n test -f "$dest"; then
      sudo -n install -m 600 -o etfwatch -g etfwatch "$file" "$dest"
    fi
  done
fi
old=$(readlink -f "$root/current" || true)
sudo -n ln -s "$release" "$root/next-$name"
sudo -n mv -Tf "$root/next-$name" "$root/current"
sudo -n install -m 644 cloud/etf-watch.service /etc/systemd/system/etf-watch.service
sudo -n systemctl daemon-reload
sudo -n systemctl enable etf-watch
sudo -n systemctl restart etf-watch
for i in $(seq 1 25); do
  if curl --silent --fail --max-time 2 'http://127.0.0.1:18765/health' | grep -q '"app":"etf-watch"'; then
    echo "Release $release active"
    exit 0
  fi
  sleep 1
done
if test -n "$old" && test "$old" != "$root/current" && test -d "$old"; then
  sudo -n ln -s "$old" "$root/rollback-$name"
  sudo -n mv -Tf "$root/rollback-$name" "$root/current"
  sudo -n systemctl restart etf-watch
fi
echo 'Release failed' >&2
exit 1
