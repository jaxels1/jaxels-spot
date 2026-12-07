#!/usr/bin/env bash
# jaxels home server on Proxmox: creates a container named "spot" with the Echo Spot's voice, and everything it falls
# back to when the internet is down or Gemini is out of quota (or always, with the switch on Local):
#   Thinking  Ollama + granite4:tiny-h                       port 11434
#   Hearing   Speaches (Whisper) + faster-whisper-base.en    port 8000
#   Voice     Speaches (Piper) + piper-en_US-ryan-medium     port 8000 (Kokoro, a slower voice, on 8880 if you start it)
#   Search    SearXNG (web search, done here in about a second) port 8888
#   Music     YouTube Music search and audio (music/ next to this file) port 8890
#
# Run it as root in the Proxmox host's Shell (web page: the host, then Shell). It needs internet access while it
# runs (a few GB of downloads). Running it again reuses the "spot" container and only fills in what is missing.
#
# Options (environment variables): CORES (default 6), MEMORY in MB (default 7168), DISK in GB (default 40),
# MODEL (default granite4:tiny-h), WHISPER (default Systran/faster-whisper-base.en),
# VOICE (default speaches-ai/piper-en_US-ryan-medium), STORAGE (default: local-lvm if present, else local),
# BRIDGE (default vmbr0).
set -euo pipefail

CORES=${CORES:-6}
MEMORY=${MEMORY:-7168}
DISK=${DISK:-40}
MODEL=${MODEL:-granite4:tiny-h}
WHISPER=${WHISPER:-Systran/faster-whisper-base.en}
VOICE=${VOICE:-speaches-ai/piper-en_US-ryan-medium}
BRIDGE=${BRIDGE:-vmbr0}
NAME=spot

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }

command -v pct >/dev/null || die "run this in the Proxmox host's Shell (pct was not found)."
[ "$(id -u)" = 0 ] || die "run this as root."
getent hosts deb.debian.org >/dev/null || die "this network has no internet right now. Try again when it does."

# ---- the container -----------------------------------------------------------------------------------------
ID=$(pct list | awk -v name="$NAME" 'NR > 1 && $NF == name { print $1; exit }')
if [ -n "$ID" ]; then
  say "Using the existing container $ID ($NAME)"
else
  if [ -z "${STORAGE:-}" ]; then
    if pvesm status | awk 'NR > 1 { print $1 }' | grep -qx local-lvm; then STORAGE=local-lvm; else STORAGE=local; fi
  fi
  say "Finding the Debian 12 template"
  pveam update >/dev/null
  TEMPLATE=$(pveam available --section system | awk '{ print $2 }' | grep '^debian-12-standard' | sort -V | tail -n 1)
  [ -n "$TEMPLATE" ] || die "no Debian 12 template is offered."
  pveam list local | grep -q "$TEMPLATE" || pveam download local "$TEMPLATE"
  ID=$(pvesh get /cluster/nextid)
  say "Creating container $ID ($NAME): $CORES cores, $MEMORY MB memory, $DISK GB disk on $STORAGE"
  pct create "$ID" "local:vztmpl/$TEMPLATE" --hostname "$NAME" --cores "$CORES" --memory "$MEMORY" --swap 512 \
    --rootfs "$STORAGE:$DISK" --net0 "name=eth0,bridge=$BRIDGE,ip=dhcp" --unprivileged 1 --features nesting=1,keyctl=1 \
    --onboot 1 --startup order=1,up=30 --cpuunits 1000 --description "jaxels: thinking, hearing and voice for the Echo Spot"
fi
pct status "$ID" | grep -q running || pct start "$ID"

say "Waiting for the container's network"
for _ in $(seq 1 60); do pct exec "$ID" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 2; done
pct exec "$ID" -- getent hosts deb.debian.org >/dev/null 2>&1 || die "the container did not get internet access (check $BRIDGE and DHCP)."

# ---- Docker and the three services -------------------------------------------------------------------------
say "Installing Docker in the container"
pct exec "$ID" -- bash -c 'export DEBIAN_FRONTEND=noninteractive; command -v docker-compose >/dev/null || { apt-get update -q && apt-get install -y -q docker.io docker-compose curl; }'

say "Writing /opt/jaxels/compose.yaml"
COMPOSE=$(mktemp)
cat > "$COMPOSE" <<'YAML'
# jaxels home server (written by setup-proxmox.sh)
services:
  ollama:
    image: ollama/ollama:latest
    ports: ["11434:11434"]
    environment:
      OLLAMA_KEEP_ALIVE: 24h
      OLLAMA_CONTEXT_LENGTH: 8192
      OLLAMA_MAX_LOADED_MODELS: 1
      OLLAMA_NUM_PARALLEL: 1
    volumes: [ollama:/root/.ollama]
    restart: unless-stopped
  whisper:
    image: ghcr.io/speaches-ai/speaches:latest-cpu
    environment:
      STT_MODEL_TTL: "-1"
      HF_HUB_OFFLINE: "${JAXELS_SPEECH_OFFLINE:-1}"
    ports: ["8000:8000"]
    volumes: [whisper:/home/ubuntu/.cache/huggingface/hub]
    restart: unless-stopped
  kokoro:
    image: ghcr.io/remsky/kokoro-fastapi-cpu:latest
    ports: ["8880:8880"]
    profiles: [kokoro]
    restart: unless-stopped
  searxng:
    image: searxng/searxng:latest
    ports: ["8888:8080"]
    volumes: ["./searxng:/etc/searxng:rw"]
    restart: unless-stopped
  music:
    build: ./music
    ports: ["8890:8890"]
    volumes: [music:/data]
    restart: unless-stopped
volumes:
  ollama:
  whisper:
  music:
YAML
pct exec "$ID" -- mkdir -p /opt/jaxels
pct push "$ID" "$COMPOSE" /opt/jaxels/compose.yaml
rm -f "$COMPOSE"

# SearXNG's settings: answers in JSON (what jaxels reads), no bot limiter (only the Spot asks), and every search engine
# gets 2 s at most, so one slow engine cannot hold up an answer. Kept as it is when it already exists.
say "Setting up web search (SearXNG)"
pct exec "$ID" -- bash -c 'set -e; mkdir -p /opt/jaxels/searxng; f=/opt/jaxels/searxng/settings.yml
  [ -s "$f" ] && exit 0
  key=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d " \n")
  printf "%s\n" "# jaxels: web search for the Spot (written by setup-proxmox.sh)" "use_default_settings: true" "server:" \
    "  secret_key: \"$key\"" "  limiter: false" "  image_proxy: false" "search:" "  formats: [html, json]" "  safe_search: 1" \
    "outgoing:" "  request_timeout: 2.0" "  max_request_timeout: 3.0" > "$f"; chmod 644 "$f"'

# Music: music/app.py and music/Dockerfile, packed by tools/pack_music.py (base64 of a .tar.gz).
say "Writing the music service"
PACK=$(mktemp)
grep -v '^#' <<'MUSIC' | base64 -d > "$PACK"
# music payload begins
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
mwJkHdXaKwWwV/gLFZc05LXyJayItBcTRnwgFXjNrO1+MMJ9bivRJmjweA1c/EPRJzoTANW+2JV/l/IjvHSdET//f33/rdvrHfQ2
vv/We4zmu++//QrlS1V/C6n6INvG9xTsBxj8SigYM0m+v2VTheQbTUutIaCmepmyEqqyhMyHsr5UpK7hBn1vz6rlM01T5wtN9c84
iaNux5/Fn2C5LFI4eCynKdxWy6QzH4OCPsbXfeb8dtbvj17/pFZ4ezpd9h+Fvf1OjoTp1g+v3/yMFC6yGgYEL8y86R5d9E+gNflK
7a3zbI8/UrOHSq5rHb17hcDTSvF3GZDe2elACXPeTAeJM8qc4QxN5GjkuRL2q6/U4oxadVbKTa8RYCL+JCM+R7Za7cl16/AvbxCk
k08L/fDTjzguy1mBdyackeOC8WETks479WADmAcuMN9hPR/3+Ftg+9991VNXV0rT1/0e4NNciUkZZNqYbLBaEuKz4MFTuAh6YhCr
OmsXcPg3OxG7K7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7uyK7vyLyn/B6S++IIAeAAA
# music payload ends
MUSIC
pct push "$ID" "$PACK" /tmp/jaxels-music.tgz && rm -f "$PACK"
pct exec "$ID" -- bash -c 'mkdir -p /opt/jaxels/music && tar xzf /tmp/jaxels-music.tgz -C /opt/jaxels/music && rm -f /tmp/jaxels-music.tgz'

say "Downloading and starting Ollama, Whisper, SearXNG and music (a few GB, this takes a while)"
# add-search.sh and add-music.sh run SearXNG and music on their own; compose takes them over from here, on the same ports.
pct exec "$ID" -- bash -c 'docker rm -f jaxels-searxng jaxels-music >/dev/null 2>&1 || true; cd /opt/jaxels && docker-compose pull && docker-compose build --pull music && JAXELS_SPEECH_OFFLINE=0 docker-compose up -d'

wait_for() { # url, name
  for _ in $(seq 1 90); do pct exec "$ID" -- curl -fsS -o /dev/null "$1" 2>/dev/null && return 0; sleep 2; done
  die "$2 did not start. Look with: pct exec $ID -- docker-compose -f /opt/jaxels/compose.yaml logs"
}
wait_for http://localhost:11434/api/tags Ollama
wait_for http://localhost:8000/v1/models Whisper
wait_for "http://localhost:8888/search?q=test&format=json" SearXNG
wait_for http://localhost:8890/health Music

say "Downloading the thinking model $MODEL"
pct exec "$ID" -- bash -c "cd /opt/jaxels && docker-compose exec -T ollama ollama pull '$MODEL'"

say "Downloading the hearing model $WHISPER"
pct exec "$ID" -- curl -fsS -X POST "http://localhost:8000/v1/models/$WHISPER" >/dev/null \
  || echo "  (could not download $WHISPER through the API; jaxels' Check home server button will say if it is missing)"

say "Downloading the voice $VOICE"
pct exec "$ID" -- curl -fsS -X POST "http://localhost:8000/v1/models/$VOICE" >/dev/null   || echo "  (could not download $VOICE through the API; jaxels' Check home server button will say if it is missing)"

# Speaches was started able to download (above). From now on it uses only what it has, so that loading a model never
# waits on the internet: with the internet blocked, Whisper once stopped answering.
say "Speaches: from now on only the downloaded models"
pct exec "$ID" -- bash -c 'cd /opt/jaxels && docker-compose up -d whisper'
wait_for http://localhost:8000/v1/models Whisper

# ---- a time server for the Spot -----------------------------------------------------------------------------
# The Spot forgets the date when unplugged and gets it back over NTP, which some routers block. jaxels then asks the
# home server instead. chrony serves the container's clock (the Proxmox host's) to the local network; -x because a
# container cannot set the clock itself, "local" so it answers even when the internet's time servers are out of reach.
say "Setting up a time server for the Spot"
pct exec "$ID" -- bash -c 'set -e; export DEBIAN_FRONTEND=noninteractive
  command -v chronyd >/dev/null || { apt-get update -q && apt-get install -y -q chrony; }
  printf "%s\n" "# jaxels: serve the time to the Spot (written by setup-proxmox.sh)" "allow 10.0.0.0/8" "allow 172.16.0.0/12" \
    "allow 192.168.0.0/16" "local stratum 8" > /etc/chrony/conf.d/jaxels.conf
  sed -i "s/^DAEMON_OPTS=.*/DAEMON_OPTS=\"-F 1 -x\"/" /etc/default/chrony
  mkdir -p /etc/systemd/system/chrony.service.d
  printf "%s\n" "[Unit]" "ConditionCapability=" > /etc/systemd/system/chrony.service.d/jaxels.conf
  systemctl daemon-reload && systemctl enable chrony >/dev/null 2>&1 && systemctl restart chrony' \
  || echo "  (the time server did not start; jaxels works without it, but the Spot's clock may be wrong after it is unplugged)"

# ---- done ---------------------------------------------------------------------------------------------------
ADDRESS=$(pct exec "$ID" -- hostname -I | awk '{ print $1 }')
say "Done. Container $ID ($NAME) is at $ADDRESS"
cat <<EOF

  On your phone, open jaxels' settings -> Connections -> Home server:
    Address:  $ADDRESS
  Save, then press "Check home server". It should say Thinking, Hearing, Voice, Search and Music are ready.
  The Spot also takes its time from here (port 123) when your router blocks internet time.

  The container starts by itself when Proxmox starts. Tip: give it a fixed address in your router
  (DHCP reservation) so jaxels can always find it.
EOF
