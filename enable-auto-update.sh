#!/usr/bin/env bash
# Run as root after server-setup.sh. Usage: ./enable-auto-update.sh https://github.com/OWNER/REPO.git
set -euo pipefail
REPO=${1:?Give the repo URL}; HERE=$(cd "$(dirname "$0")" && pwd); SRC=/opt/purdue-section-watcher-src
command -v git >/dev/null || apt-get install -yq git
[ -d $SRC/.git ] || { install -d -o sectionwatch $SRC; runuser -u sectionwatch -- git clone -q "$REPO" $SRC; }
install -m 755 "$HERE/update.sh" /usr/local/sbin/purdue-section-watcher-update

mkdir -p /etc/systemd/system/purdue-section-watcher.service.d
# Let a switch in progress finish before stopping.
printf '[Service]\nKillMode=mixed\nTimeoutStopSec=300\n' > /etc/systemd/system/purdue-section-watcher.service.d/stop.conf
cat > /etc/systemd/system/purdue-section-watcher-update.service <<U
[Unit]
Description=Update the Purdue section watcher from GitHub
Wants=network-online.target
After=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/purdue-section-watcher-update
U
cat > /etc/systemd/system/purdue-section-watcher-update.timer <<U
[Unit]
Description=Check GitHub for section watcher updates
[Timer]
OnBootSec=3min
OnUnitInactiveSec=5min
[Install]
WantedBy=timers.target
U
systemctl daemon-reload
systemctl enable --now purdue-section-watcher-update.timer
echo "Auto-update is on."
