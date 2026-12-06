#!/usr/bin/env bash
# jaxels: adds web search (SearXNG, port 8888) to a "spot" container that setup-proxmox.sh made before search existed.
# Run it as root in the Proxmox host's Shell. It touches nothing else: Ollama, Whisper, Piper and Kokoro keep running.
# Running setup-proxmox.sh again later also works; it takes this search over.
#
# To paste it into the Shell instead of copying the file, paste everything from "bash <<'JAXELS'" to "JAXELS":
# a script pasted straight into a shell would close the Shell on its first error.
bash <<'JAXELS'
set -euo pipefail
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
[ -n "$ID" ] || { echo "No container named spot. Run setup-proxmox.sh instead."; exit 1; }
pct status "$ID" | grep -q running || pct start "$ID"
echo "==> Adding web search (SearXNG) to container $ID"
pct exec "$ID" -- bash -c '
  set -e; mkdir -p /opt/jaxels/searxng; f=/opt/jaxels/searxng/settings.yml
  # Answers in JSON (what jaxels reads), no bot limiter (only the Spot asks), at most 2 s per search engine.
  if [ ! -s "$f" ]; then
    key=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d " \n")
    printf "%s\n" "# jaxels: web search for the Spot (written by add-search.sh)" "use_default_settings: true" "server:" \
      "  secret_key: \"$key\"" "  limiter: false" "  image_proxy: false" "search:" "  formats: [html, json]" "  safe_search: 1" \
      "outgoing:" "  request_timeout: 2.0" "  max_request_timeout: 3.0" > "$f"
  fi
  if ! docker ps --format "{{.Ports}}" | grep -q ":8888->"; then
    docker rm -f jaxels-searxng >/dev/null 2>&1 || true
    docker run -d --name jaxels-searxng --restart unless-stopped -p 8888:8080 -v /opt/jaxels/searxng:/etc/searxng:rw searxng/searxng:latest >/dev/null
  fi
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://localhost:8888/search?q=test&format=json" 2>/dev/null && break; sleep 2; done
  if curl -fsS "http://localhost:8888/search?q=test&format=json" 2>/dev/null | grep -q "\"results\""; then
    echo "==> Search is ready on port 8888."
  else
    echo "==> Search did not answer yet. Look with: docker logs jaxels-searxng"; exit 1
  fi'
echo "    On your phone: jaxels settings, Connections, Home server, Check home server: it should say Search: ready."
JAXELS
