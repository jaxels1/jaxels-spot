#!/usr/bin/env bash
# jaxels: keeps the home server from running out of memory. On 5 December 2026 it did: with the memory full, the host
# swapped to its hard disk and nothing answered until it was switched off. Run it as root in the Proxmox host's Shell.
# It changes only the "spot" container (jaxels), and shows the memory of every container before and after:
#   - Ollama keeps one model in memory at a time and answers one question at a time. By default it keeps up to three
#     models: the old qwen3:8b, a bigger model, could sit next to granite4:tiny-h (4.5 GB, measured).
#   - Kokoro, the slower voice, is stopped (jaxels speaks with Piper). KOKORO=keep leaves it running.
#   - The container may use 7 GB of memory (MEMORY, in MB, to change it; more if it needs more) instead of 12 GB, and
#     512 MB of swap instead of 2 GB, so it can no longer take the memory the host and the other containers need.
#   - When the CPU is busy, it gets ten times the share of a container with the default share, and when Proxmox
#     starts, it starts first and the others 30 s later, so they do not all read the disk at once.
# Ollama restarts, so it loads its model again at the end (about 35 s).
#
# To paste it into the Shell instead of copying the file, paste everything from "bash <<'JAXELS'" to "JAXELS".
# Options go before it on their own line, for example: export MEMORY=8192 KOKORO=keep
bash <<'JAXELS'
set -euo pipefail
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
[ -n "$ID" ] || { echo "No container named spot. Run setup-proxmox.sh instead."; exit 1; }
pct status "$ID" | grep -q running || pct start "$ID"
MODEL=${MODEL:-granite4:tiny-h}

anon() { awk '$1 == "anon" { print int($2 / 1048576) }' "/sys/fs/cgroup/lxc/$1/memory.stat" 2>/dev/null || echo "?"; }
report() {
  echo "--- Host memory, MB (\"available\" is what is left):"
  free -m | sed 's/^/    /'
  [ -r /proc/spl/kstat/zfs/arcstats ] && awk '$1 == "size" { printf "    ZFS disk cache: %d MB\n", $3 / 1048576 }' /proc/spl/kstat/zfs/arcstats
  echo "--- Containers: memory limit / swap limit, and memory in use by programs (MB):"
  for ct in $(pct list | awk 'NR > 1 { print $1 }'); do
    conf=$(pct config "$ct")
    get() { printf '%s\n' "$conf" | awk -F': ' -v key="$1" '$1 == key { print $2 }'; }
    printf "    CT %-5s %-16s %-8s limit %6s / %5s   in use %6s\n" "$ct" "$(get hostname)" "$(pct status "$ct" | awk '{ print $2 }')" \
      "$(get memory)" "$(get swap)" "$(anon "$ct")"
  done
  qm list 2>/dev/null | awk 'NR > 1 { printf "    VM %-5s %-16s %-8s memory %6s\n", $1, $2, $3, $4 }'
  echo "--- Inside spot ($ID):"
  pct exec "$ID" -- docker stats --no-stream --format '    {{.Name}}: {{.MemUsage}}' 2>/dev/null || true
  pct exec "$ID" -- curl -fsS -m 5 http://localhost:11434/api/ps 2>/dev/null \
    | grep -o '"name":"[^"]*"\|"size":[0-9]*' | sed 's/^"[a-z]*"://; s/"//g' | paste - - \
    | awk '{ printf "    Ollama has %s loaded: %d MB\n", $1, $2 / 1048576 }' || true
}

echo "==> Before"
report

echo "==> Ollama: one model and one question at a time"
pct exec "$ID" -- bash -c 'set -e; f=/opt/jaxels/compose.yaml
  grep -q OLLAMA_MAX_LOADED_MODELS "$f" || sed -i "s/^\( *\)OLLAMA_KEEP_ALIVE:.*/&\n\1OLLAMA_MAX_LOADED_MODELS: 1\n\1OLLAMA_NUM_PARALLEL: 1/" "$f"
  grep -q "OLLAMA_MAX_LOADED_MODELS: 1" "$f" || { echo "Could not change $f"; exit 1; }
  cd /opt/jaxels && docker-compose up -d ollama >/dev/null'

if [ "${KOKORO:-stop}" != keep ]; then
  echo "==> Stopping Kokoro (it stays stopped after a restart; start it again with: docker-compose start kokoro)"
  pct exec "$ID" -- bash -c 'cd /opt/jaxels && docker-compose stop kokoro >/dev/null 2>&1 || docker stop $(docker ps -q --filter name=kokoro) >/dev/null 2>&1 || true'
fi

# What the container needs: what its programs use now (Ollama has just restarted, with no model loaded), plus the
# model (4.5 GB, a little more for another one), plus 1 GB to spare. Never less than MEMORY.
sleep 5
USED=$(anon "$ID"); [ "$USED" = "?" ] && USED=2000
NEED=$(( USED + 4800 + 1024 ))
LIMIT=${MEMORY:-7168}; [ "$NEED" -gt "$LIMIT" ] && LIMIT=$NEED
echo "==> Container $ID: memory limit $LIMIT MB, swap 512 MB (programs use $USED MB now, without the model)"
pct set "$ID" --memory "$LIMIT" --swap 512

echo "==> Container $ID: first in line for the CPU, and first to start"
pct set "$ID" --cpuunits 1000 --startup order=1,up=30

echo "==> Loading $MODEL again (about 35 s from the hard disk)"
for _ in $(seq 1 30); do pct exec "$ID" -- curl -fsS -o /dev/null http://localhost:11434/api/version 2>/dev/null && break; sleep 2; done
pct exec "$ID" -- curl -fsS -m 300 -o /dev/null http://localhost:11434/api/generate -d "{\"model\":\"$MODEL\",\"keep_alive\":\"24h\"}" \
  || echo "    (it did not load; the Spot's first question will load it instead)"

echo "==> After"
report

# On 6 December 2026 Ollama's model process grew to 8.3 GB (granite4:tiny-h measures 4.5 GB): these show what Ollama is
# set to and which models are on its disk, so a bigger one loaded by mistake can be found and removed.
echo "--- Ollama settings in compose.yaml:"
pct exec "$ID" -- grep -E 'OLLAMA_[A-Z_]+:' /opt/jaxels/compose.yaml | sed 's/^ */    /' || true
echo "--- Models on Ollama's disk:"
pct exec "$ID" -- bash -c 'cd /opt/jaxels && docker-compose exec -T ollama ollama list' 2>/dev/null | sed 's/^/    /' || true

TOTAL=$(free -m | awk '/^Mem:/ { print $2 }')
SUM=$(for ct in $(pct list | awk 'NR > 1 && $2 == "running" { print $1 }'); do pct config "$ct" | awk -F': ' '$1 == "memory" { print $2 }'; done | awk '{ s += $1 } END { print s + 0 }')
SUM=$(( SUM + $(qm list 2>/dev/null | awk 'NR > 1 && $3 == "running" { s += $4 } END { print s + 0 }') ))
echo
if [ $(( SUM + 1536 )) -gt "$TOTAL" ]; then
  echo "    Careful: the running containers and VMs may use $SUM MB together, and Proxmox needs about 1.5 GB, but this"
  echo "    machine has $TOTAL MB. Lower the memory of another container (its Resources page) so they fit."
else
  echo "    The running containers and VMs may use $SUM MB together; with Proxmox's own 1.5 GB that fits in $TOTAL MB."
fi
JAXELS
