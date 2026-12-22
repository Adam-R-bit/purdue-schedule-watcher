#!/usr/bin/env bash
# Installs the newest commit on main if it passes its tests. Run by a systemd timer as root.
# Repo code only ever runs as the sectionwatch user. config.json is never touched.
set -euo pipefail
APP=/opt/purdue-section-watcher; SRC=/opt/purdue-section-watcher-src; SVC=purdue-section-watcher
FILES="lib.mjs login.mjs scrape.mjs swap.mjs watcher.mjs package.json"
as() { runuser -u sectionwatch -- env HOME=/home/sectionwatch PLAYWRIGHT_BROWSERS_PATH=$APP/browsers "$@"; }
exec 9>/run/$SVC-update.lock; flock -n 9 || exit 0

as git -C $SRC fetch -q origin main
NEW=$(as git -C $SRC rev-parse origin/main)
[ "$NEW" != "$(cat $SRC.seen 2>/dev/null || true)" ] || exit 0
echo "$NEW" > $SRC.seen   # a bad commit is tried once, not every 5 minutes
as git -C $SRC reset -q --hard "$NEW"
echo "New commit ${NEW:0:7}"

cd $SRC
for f in *.mjs; do as node --check "$f"; done
as node --test logic.test.mjs > /dev/null || { echo "Tests failed; keeping the current version."; exit 1; }

SAME=1; for f in $FILES; do cmp -s "$SRC/$f" "$APP/$f" || SAME=0; done
[ $SAME = 0 ] || { echo "Nothing to install."; exit 0; }

OLD=$(mktemp -d); trap 'rm -rf "$OLD"' EXIT
(cd $APP && cp $FILES "$OLD"/)
put() { for f in $FILES; do install -o sectionwatch -m 644 "$1/$f" "$APP/$f"; done; }
deps() { (cd $APP && as npm install --omit=dev --no-audit --no-fund --silent && as npx playwright-core install chromium); }
CHANGED=0; cmp -s $SRC/package.json $APP/package.json || CHANGED=1

ok() {
  [ $CHANGED = 0 ] || deps || return 1
  systemctl is-active -q $SVC || return 0   # leave it off if you turned it off
  local n; n=$(systemctl show -p NRestarts --value $SVC)
  systemctl restart $SVC || return 1        # waits for a switch in progress
  sleep 30
  systemctl is-active -q $SVC && [ "$(systemctl show -p NRestarts --value $SVC)" -le "$n" ]
}
put $SRC
if ok; then echo "Installed ${NEW:0:7}"; else
  echo "New version did not start; rolling back."
  put "$OLD"; [ $CHANGED = 0 ] || deps || true; systemctl restart $SVC; exit 1
fi
