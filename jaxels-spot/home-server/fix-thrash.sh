#!/usr/bin/env bash
# jaxels: stops the home server from locking up on its hard disk when memory runs short. On 5 and 6 December 2026 the
# "spot" container ran out of room three times: the disk light stayed on and nothing answered until it was stopped.
# Run it as root in the Proxmox host's Shell, after "spot" is running again. It changes:
#   - Each jaxels service gets a hard memory cap of its own: Ollama 7 GB (granite4:tiny-h measured 4.5 GB loaded, its
#     container 5.0 GB), Whisper/Piper 2 GB, SearXNG 1 GB, music 1 GB, Kokoro 2 GB. If one grows past its cap, only it
#     restarts (Docker brings it back), instead of the whole container grinding.
#   - The "spot" container no longer swaps (swap 0). Swapping onto the hard disk is what made everything hang.
#   - The host keeps programs in memory rather than swapping them out early (vm.swappiness 10; Proxmox's default is 60).
#   - A memory log, once a minute: the host's free memory, "spot"'s use, each service's use and the biggest programs,
#     in /var/log/jaxels-memory.log (the last 20000 lines). Next time, it shows what grew.
# compose.yaml is kept as compose.yaml.before-fix-thrash. Ollama restarts, so it loads its model again (about 35 s).
# To undo: put that file back and run docker-compose up -d in /opt/jaxels; pct set <id> --swap 512;
# rm /etc/sysctl.d/90-jaxels.conf /etc/cron.d/jaxels-memory /usr/local/sbin/jaxels-memory-log.
#
# To paste it into the Shell instead of copying the file, paste everything from "bash <<'JAXELS'" to "JAXELS".
bash <<'JAXELS'
set -euo pipefail
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
[ -n "$ID" ] || { echo "No container named spot."; exit 1; }
pct status "$ID" | grep -q running || { echo "Start the spot container first (its page in Proxmox, Start)."; exit 1; }
MODEL=${MODEL:-granite4:tiny-h}

echo "==> Memory caps for each service in /opt/jaxels/compose.yaml"
pct exec "$ID" -- bash -c 'set -e; cd /opt/jaxels
  if grep -q "mem_limit:" compose.yaml; then echo "    (already there)"; else
    cp compose.yaml compose.yaml.before-fix-thrash
    # After each service'"'"'s "restart:" line, its cap; memswap_limit the same, so it never swaps either.
    awk '"'"'
      /^  [a-z][a-z0-9_-]*:$/ { service = substr($1, 1, length($1) - 1) }
      /^[a-z]/ { service = "" }
      { print }
      /^    restart:/ && service != "" {
        cap = (service == "ollama") ? "7g" : (service == "whisper" || service == "kokoro") ? "2g" : "1g"
        printf "    mem_limit: %s       # jaxels: its own cap (fix-thrash.sh)\n    memswap_limit: %s\n", cap, cap
      }'"'"' compose.yaml.before-fix-thrash > compose.yaml
    if ! docker-compose config >/dev/null 2>&1; then
      cp compose.yaml.before-fix-thrash compose.yaml
      echo "    docker-compose did not accept the change: compose.yaml is as it was."; exit 1
    fi
    grep -c "mem_limit:" compose.yaml | sed "s/^/    services capped: /"
  fi
  # Only the services compose runs: SearXNG and music may be containers of their own (add-search.sh, add-music.sh),
  # capped below instead, and Kokoro stays stopped (jaxels speaks with Piper).
  docker-compose up -d ollama whisper >/dev/null 2>&1 || docker-compose up -d ollama whisper
  for c in $(docker ps --format "{{.Names}}" | grep -E "searxng|music"); do
    docker update --memory 1g --memory-swap 1g "$c" >/dev/null && echo "    $c: capped at 1 GB"
  done
  if [ "${KOKORO:-stop}" != keep ]; then
    for c in $(docker ps --format "{{.Names}}" | grep kokoro); do docker stop "$c" >/dev/null; docker update --restart no "$c" >/dev/null; echo "    $c: stopped"; done
  fi'

echo "==> Container $ID: no swap"
pct set "$ID" --swap 0

echo "==> Host: vm.swappiness 10"
printf '# jaxels (fix-thrash.sh): keep programs in memory rather than swapping them to the hard disk early.\nvm.swappiness = 10\n' > /etc/sysctl.d/90-jaxels.conf
sysctl -q -p /etc/sysctl.d/90-jaxels.conf

echo "==> Memory log every minute: /var/log/jaxels-memory.log"
cat > /usr/local/sbin/jaxels-memory-log <<'LOG'
#!/usr/bin/env bash
# jaxels (fix-thrash.sh): one memory snapshot a minute, the last 20000 lines kept. Never waits on a stuck container.
exec 9>/run/jaxels-memory-log.lock; flock -n 9 || exit 0
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
LOG=/var/log/jaxels-memory.log
{
  echo "=== $(date '+%F %T')  host: $(free -m | awk '/^Mem:/ { printf "available %d MB", $7 } /^Swap:/ { printf ", swap used %d MB", $3 }')"
  [ -n "$ID" ] && awk '$1 == "anon" { printf "spot programs: %d MB\n", $2 / 1048576 }' "/sys/fs/cgroup/lxc/$ID/memory.stat" 2>/dev/null
  [ -n "$ID" ] && timeout 20 pct exec "$ID" -- docker stats --no-stream --format '  {{.Name}}: {{.MemUsage}}' 2>/dev/null
  [ -n "$ID" ] && timeout 10 pct exec "$ID" -- ps -eo rss=,comm= --sort=-rss 2>/dev/null | head -5 | awk '{ printf "  %s %d MB\n", $2, $1 / 1024 }'
} >> "$LOG" 2>&1
tail -n 20000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
LOG
chmod 755 /usr/local/sbin/jaxels-memory-log
echo '* * * * * root /usr/local/sbin/jaxels-memory-log' > /etc/cron.d/jaxels-memory
/usr/local/sbin/jaxels-memory-log

echo "==> Loading $MODEL again (about 35 s from the hard disk)"
for _ in $(seq 1 30); do pct exec "$ID" -- curl -fsS -o /dev/null http://localhost:11434/api/version 2>/dev/null && break; sleep 2; done
pct exec "$ID" -- curl -fsS -m 300 -o /dev/null http://localhost:11434/api/generate -d "{\"model\":\"$MODEL\",\"keep_alive\":\"24h\"}" \
  || echo "    (it did not load; the Spot's first question will load it instead)"

echo "==> Now (each service: in use / its cap):"
pct exec "$ID" -- docker stats --no-stream --format '    {{.Name}}: {{.MemUsage}}' || true
echo "--- Container $ID: $(pct config "$ID" | awk -F': ' '$1 == "memory" { m = $2 } $1 == "swap" { s = $2 } END { printf "memory %s MB, swap %s MB", m, s }')"
echo "--- Host: $(free -m | awk '/^Mem:/ { printf "available %d MB", $7 } /^Swap:/ { printf ", swap used %d MB", $3 }'), swappiness $(cat /proc/sys/vm/swappiness)"
echo "If a cap above reads the same as the whole container's memory, Docker could not set it; tell jaxels' maker."
JAXELS
