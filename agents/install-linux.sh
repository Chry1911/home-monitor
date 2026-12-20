#!/usr/bin/env bash
# Home Monitor - installa l'agente come servizio systemd.
# Con --docker in fondo legge anche i container: il servizio entra nel gruppo docker, che equivale a poteri di root.
# Uso: bash install-linux.sh http://IP-DEL-SERVER:8088 TOKEN [--docker]     Rimozione: bash install-linux.sh --remove
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Esegui come root."; exit 1; }
svc=/etc/systemd/system/home-monitor-agent.service
bin=/usr/local/bin/home-monitor-agent
env=/etc/home-monitor-agent.env

if [ "${1:-}" = --remove ]; then
  systemctl disable --now home-monitor-agent 2>/dev/null || true
  rm -f "$svc" "$bin" "$env"; systemctl daemon-reload
  echo "Agente rimosso."; exit 0
fi
[[ "${1:-}" =~ ^https?://[A-Za-z0-9.:-]+$ && "${2:-}" =~ ^[A-Za-z0-9_-]{16,}$ ]] ||
  { echo "Uso: bash install-linux.sh http://IP-DEL-SERVER:8088 TOKEN"; exit 1; }
extra=
if [ "${3:-}" = --docker ]; then
  getent group docker >/dev/null || { echo "Docker non trovato su questa macchina."; exit 1; }
  extra=SupplementaryGroups=docker
fi
command -v curl >/dev/null || { echo "Manca curl: apt install curl"; exit 1; }

curl -fsS "$1/agent/agent-linux.sh" -o "$bin"; chmod 755 "$bin"
(umask 077; printf 'HM_SERVER=%s\nHM_TOKEN=%s\n' "$1" "$2" > "$env")
HM_SERVER=$1 HM_TOKEN=$2 "$bin" --once || { echo "Il server non accetta i dati: controlla indirizzo, token e firewall."; exit 1; }

cat > "$svc" <<EOF
[Unit]
Description=Home Monitor agent
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=$env
ExecStart=$bin
Restart=always
RestartSec=15
DynamicUser=yes
NoNewPrivileges=yes
$extra

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable home-monitor-agent
systemctl restart home-monitor-agent
echo "Agente installato: il PC comparirà nella dashboard entro 15 secondi."
