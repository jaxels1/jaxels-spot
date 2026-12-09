#!/usr/bin/env bash
# jaxels: lets the home server's web search (SearXNG) reach the internet through the Spot, for a home server whose
# network has no internet of its own while the Spot gets it from the relay (Settings, Internet). The Spot then passes
# the search on to the relay the same way it already does for the music service (port 3129, which answers the home
# server alone and only while the relay is in use). Without this, search and pictures on Local find nothing there.
#
# Run it as root in the Proxmox host's Shell, after add-search.sh (or setup-proxmox.sh). Put the Spot's address on the
# SPOT= line first: Settings, Connections on the Spot shows it. Give the Spot a fixed address in your router, or run
# this again when it changes. SPOT=off takes the setting out again (and so does the backup it makes).
#
# To paste it into the Shell instead of copying the file, paste everything from "bash <<'JAXELS'" to "JAXELS".
bash <<'JAXELS'
SPOT="the Spot's address, such as 192.168.1.50, or off"
set -euo pipefail
case "$SPOT" in off|[0-9]*.[0-9]*.[0-9]*.[0-9]*) ;; *) echo "Put the Spot's address (or off) on the SPOT= line first."; exit 1 ;; esac
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
[ -n "$ID" ] || { echo "No container named spot. Run setup-proxmox.sh first."; exit 1; }
pct status "$ID" | grep -q running || pct start "$ID"
pct exec "$ID" -- env SPOT="$SPOT" bash -c '
  set -e; f=/opt/jaxels/searxng/settings.yml
  [ -s "$f" ] || { echo "No search yet. Run add-search.sh first."; exit 1; }
  grep -q "^# jaxels: web search for the Spot" "$f" || { echo "$f was not written by jaxels; change it by hand."; exit 1; }
  [ -e "$f.before-spot" ] || cp "$f" "$f.before-spot"
  key=$(sed -n "s/^  secret_key: \"\(.*\)\"$/\1/p" "$f"); [ -n "$key" ] || key=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d " \n")
  {
    printf "%s\n" "# jaxels: web search for the Spot (written by add-search.sh, search-via-spot.sh)" "use_default_settings: true" \
      "server:" "  secret_key: \"$key\"" "  limiter: false" "  image_proxy: false" "search:" "  formats: [html, json]" "  safe_search: 1" "outgoing:"
    if [ "$SPOT" = off ]; then printf "%s\n" "  request_timeout: 2.0" "  max_request_timeout: 3.0"
    # Through a phone hotspot each engine gets a little longer; jaxels waits up to 4 s for a search, 5 s for a picture.
    else printf "%s\n" "  request_timeout: 3.0" "  max_request_timeout: 3.5" "  proxies:" "    all://:" "      - http://$SPOT:3129"; fi
  } > "$f.new"
  mv "$f.new" "$f"
  docker restart jaxels-searxng >/dev/null
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://localhost:8888/search?q=test&format=json" 2>/dev/null && break; sleep 2; done
  n=$(curl -fsS -m 10 "http://localhost:8888/search?q=moon&format=json" 2>/dev/null | grep -o "\"url\": *\"http" | wc -l || true)
  if [ "${n:-0}" -gt 0 ]; then echo "==> Search works: $n results for \"moon\"."
  elif [ "$SPOT" = off ]; then echo "==> Search goes out on its own again (it found nothing just now: is there internet here?)."
  else echo "==> Search found nothing through the Spot. Is the Spot on the relay (Settings, Internet) and at $SPOT?"; exit 1; fi'
JAXELS
