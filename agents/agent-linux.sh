#!/usr/bin/env bash
# Home Monitor - agente Linux (anche per l'host Proxmox: ne legge le temperature).
# Variabili: HM_SERVER, HM_TOKEN. Opzioni: --once (un solo invio), --print (mostra il JSON).
export LC_ALL=C
clean() { tr -d '"\\\000-\037' | cut -c1-70; }
first() { [ -r "$1" ] && head -n1 "$1" 2>/dev/null; }
join() { paste -sd, -; }
is_num() { [[ "$1" =~ ^[0-9]+(\.[0-9]+)?$ ]]; }

cpu_times() { awk '/^cpu /{t=0; for(i=2;i<=9;i++) t+=$i; print t, $5+$6; exit}' /proc/stat; }

disks() {
  df -B1 --output=used,size,source,target -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs -x fuse 2>/dev/null |
    awk 'NR>1 && $2>0 && $4!~/^\/(boot|etc|run|sys|proc|dev)(\/|$)/ && !seen[$3]++ && n++<20 {
      m=$4; for(i=5;i<=NF;i++) m=m" "$i; gsub(/["\\]/,"",m); printf "{\"name\":\"%s\",\"used\":%s,\"total\":%s}\n", m,$1,$2}' | join
}

temps() {
  local h f n l v
  for h in /sys/class/hwmon/hwmon*; do
    n=$(first "$h/name" | clean)
    for f in "$h"/temp*_input; do
      v=$(first "$f"); is_num "$v" || continue
      l=$(first "${f%_input}_label" | clean)
      echo "{\"name\":\"$n${l:+ - $l}\",\"c\":$(awk -v v="$v" 'BEGIN{printf "%.1f", v/1000}')}"
    done
  done | head -n 40 | join
}

gpus() {
  if command -v nvidia-smi >/dev/null; then
    nvidia-smi --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw,power.limit --format=csv,noheader,nounits 2>/dev/null |
      awk -F', *' 'function n(x){return x ~ /^[0-9.]+$/ ? x : "null"} NF>=5{gsub(/["\\]/,"",$1)
        printf "{\"name\":\"%s\",\"load\":%s,\"temp\":%s,\"memUsed\":%.0f,\"memTotal\":%.0f,\"power\":%s,\"powerMax\":%s}\n",$1,n($2),n($3),$4*1048576,$5*1048576,n($6),n($7)}'
  fi
  local d b t
  for d in /sys/class/drm/card[0-9]/device; do
    b=$(first "$d/gpu_busy_percent"); is_num "$b" || continue
    t=$(cat "$d"/hwmon/hwmon*/temp1_input 2>/dev/null | head -n1)
    is_num "$t" && t=$((t / 1000)) || t=null
    echo "{\"name\":\"GPU AMD\",\"load\":$b,\"temp\":$t}"
  done
}

macs() {
  local i
  for i in /sys/class/net/*; do
    case "${i##*/}" in lo|veth*|tap*|fw*|docker*|br-*) continue;; esac
    [ "$(first "$i/operstate")" = up ] && echo "\"$(first "$i/address" | clean)\""
  done | sort -u | head -n 10 | join
}

net() {
  [ -r /proc/net/dev ] || { printf null; return; }
  awk -F'[: ]+' 'NR>2 { sub(/^ +/, ""); if ($1 !~ /^(lo|veth|tap|fw|docker|br-|vmbr|bond|wg|tun)/) { rx += $2; tx += $10 } } END { printf "{\"rx\":%.0f,\"tx\":%.0f}", rx, tx }' /proc/net/dev
}

# Calcolare lo spazio dei container (docker ps -s) pesa sul disco: lo rileggiamo ogni 5 minuti.
docker_sizes() {
  local f="${TMPDIR:-/tmp}/hm-docker-sizes.$(id -u)" now; now=$(date +%s)
  if [ ! -s "$f" ] || [ $((now - $(stat -c %Y "$f" 2>/dev/null || echo 0))) -gt 300 ]; then
    docker ps -a -s --format 'D|{{.Names}}|{{.Size}}' 2>/dev/null > "$f.tmp" && mv "$f.tmp" "$f"
  fi
  cat "$f" 2>/dev/null
}

# Solo se il servizio è stato installato con --docker.
containers() {
  command -v docker >/dev/null && docker info >/dev/null 2>&1 || return
  { docker ps -a --format 'P|{{.Names}}|{{.State}}|{{.Status}}|{{.Image}}'
    docker stats --no-stream --format 'S|{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}'
    docker_sizes; } 2>/dev/null | tr -d '"\\' |
    awk -F'|' -v n="$(nproc)" '$1=="P" && i<60 { k[++i]=$2; st[$2]=$3; s[$2]=$4; im[$2]=$5 } $1=="S" { c=$3; sub(/%/,"",c); if (c ~ /^[0-9.]+$/) { cpu[$2]=c/n; mem[$2]=$4; io[$2]=$5 } } $1=="D" { sub(/ .*/,"",$3); dk[$2]=$3 }
      END { for (j=1;j<=i;j++) { x=k[j]; printf "{\"name\":\"%s\",\"state\":\"%s\",\"status\":\"%s\",\"image\":\"%s\",\"cpu\":%s,\"mem\":\"%s\",\"net\":\"%s\",\"disk\":\"%s\"}\n", x, st[x], s[x], im[x], ((x in cpu) ? sprintf("%.1f",cpu[x]) : "null"), mem[x], io[x], dk[x] } }' | join
}

sample() {
  local t1 i1 t2 i2 cpu mem os model
  read -r t1 i1 < <(cpu_times); sleep 1; read -r t2 i2 < <(cpu_times)
  cpu=$(awk -v t=$((t2 - t1)) -v i=$((i2 - i1)) 'BEGIN{printf "%.1f", (t>0 ? (t-i)*100/t : 0)}')
  mem=$(awk '/^MemTotal/{t=$2} /^MemFree/{f=$2} /^MemAvailable/{a=$2; ok=1} END{if(!ok)a=f; printf "{\"total\":%.0f,\"used\":%.0f}", t*1024,(t-a)*1024}' /proc/meminfo)
  os=$(. /etc/os-release 2>/dev/null; printf '%s' "${PRETTY_NAME:-Linux}" | clean)
  model=$(awk -F': ' '/^model name/{print $2; exit}' /proc/cpuinfo | clean)
  printf '{"host":"%s","os":"%s","cpuModel":"%s","cpu":%s,"uptime":%s,"ram":%s,"disks":[%s],"temps":[%s],"gpus":[%s],"macs":[%s],"cores":%s,"net":%s,"containers":[%s]}' \
    "$(uname -n | clean)" "$os" "$model" "$cpu" "$(cut -d. -f1 /proc/uptime)" "$mem" "$(disks)" "$(temps)" "$(gpus | join)" "$(macs)" "$(nproc)" "$(net)" "$(containers)"
}

if [ "$1" = --print ]; then sample; echo; exit; fi
: "${HM_SERVER:?imposta HM_SERVER}" "${HM_TOKEN:?imposta HM_TOKEN}"
while :; do
  # Il token passa da -K e non dagli argomenti, visibili a tutti con "ps".
  sample | curl -fsS -m 8 -o /dev/null -K <(printf 'header = "X-Agent-Token: %s"\n' "$HM_TOKEN") \
    -H 'Content-Type: application/json' --data-binary @- "$HM_SERVER/api/agent"
  rc=$?
  [ "$1" = --once ] && exit $rc
  sleep 14
done
