#!/usr/bin/env bash
# Run as root on the server, from this folder. Debian or Ubuntu.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
SRC=$(cd "$(dirname "$0")" && pwd); APP=/opt/purdue-section-watcher; ENVF=/etc/purdue-section-watcher.env
apt-get update -q && apt-get install -yq curl ca-certificates xz-utils

if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' 2>/dev/null; then
  case $(uname -m) in x86_64) A=x64;; aarch64) A=arm64;; *) echo "Unsupported CPU"; exit 1;; esac
  T=$(mktemp -d); cd "$T"; B=https://nodejs.org/dist/latest-v22.x
  curl -fsSLO $B/SHASUMS256.txt
  F=$(grep -o "node-v[0-9.]*-linux-$A.tar.xz" SHASUMS256.txt | head -1)
  curl -fsSLO "$B/$F"; grep " $F\$" SHASUMS256.txt | sha256sum -c -
  tar -xJf "$F" -C /usr/local --strip-components=1 --no-same-owner; cd /; rm -rf "$T"
fi

if ! swapon --show | grep -q . && [ ! -e /swapfile ]; then
  fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

id sectionwatch &>/dev/null || useradd --system --create-home --shell /usr/sbin/nologin sectionwatch
mkdir -p $APP
cp "$SRC"/{package.json,lib.mjs,login.mjs,scrape.mjs,swap.mjs,watcher.mjs} $APP/
[ -e $APP/config.json ] || cp "$SRC/config.json" $APP/   # never overwrite the live config
cd $APP
export PLAYWRIGHT_BROWSERS_PATH=$APP/browsers
npm install --omit=dev --no-audit --no-fund
npx playwright-core install --with-deps chromium
chown -R sectionwatch: $APP

if [ ! -e $ENVF ]; then
  install -m 600 /dev/null $ENVF
  printf 'PURDUE_USER=\nPURDUE_PASSWORD=""\nPURDUE_TOTP_SECRET=\n' > $ENVF
fi
cat > /etc/systemd/system/purdue-section-watcher.service <<U
[Unit]
Description=Purdue section watcher
Wants=network-online.target
After=network-online.target
[Service]
User=sectionwatch
WorkingDirectory=$APP
Environment=PLAYWRIGHT_BROWSERS_PATH=$APP/browsers TZ=America/Indiana/Indianapolis
EnvironmentFile=$ENVF
ExecStart=$(command -v node) watcher.mjs
Restart=on-failure
RestartSec=60
RestartPreventExitStatus=78
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ReadWritePaths=$APP /home/sectionwatch
[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload
echo "Installed. Fill in $ENVF, then: systemctl enable --now purdue-section-watcher"
