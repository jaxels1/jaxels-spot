#!/usr/bin/env bash
# jaxels home server on Proxmox: creates a container named "spot" with the Echo Spot's voice, and everything it falls
# back to when the internet is down or Gemini is out of quota (or always, with the switch on Local):
#   Thinking  Ollama + granite4:tiny-h                       port 11434
#   Hearing   Speaches (Whisper) + faster-whisper-base.en    port 8000
#   Voice     Speaches (Piper) + piper-en_US-ryan-medium     port 8000 (Kokoro, a slower voice, on 8880)
#
# Run it as root in the Proxmox host's Shell (web page: the host, then Shell). It needs internet access while it
# runs (a few GB of downloads). Running it again reuses the "spot" container and only fills in what is missing.
#
# Options (environment variables): CORES (default 6), MEMORY in MB (default 12288), DISK in GB (default 40),
# MODEL (default granite4:tiny-h), WHISPER (default Systran/faster-whisper-base.en),
# VOICE (default speaches-ai/piper-en_US-ryan-medium), STORAGE (default: local-lvm if present, else local),
# BRIDGE (default vmbr0).
set -euo pipefail

CORES=${CORES:-6}
MEMORY=${MEMORY:-12288}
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
  pct create "$ID" "local:vztmpl/$TEMPLATE" --hostname "$NAME" --cores "$CORES" --memory "$MEMORY" --swap 2048 \
    --rootfs "$STORAGE:$DISK" --net0 "name=eth0,bridge=$BRIDGE,ip=dhcp" --unprivileged 1 --features nesting=1,keyctl=1 \
    --onboot 1 --description "jaxels: thinking, hearing and voice for the Echo Spot"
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
    volumes: [ollama:/root/.ollama]
    restart: unless-stopped
  whisper:
    image: ghcr.io/speaches-ai/speaches:latest-cpu
    ports: ["8000:8000"]
    volumes: [whisper:/home/ubuntu/.cache/huggingface/hub]
    restart: unless-stopped
  kokoro:
    image: ghcr.io/remsky/kokoro-fastapi-cpu:latest
    ports: ["8880:8880"]
    restart: unless-stopped
volumes:
  ollama:
  whisper:
YAML
pct exec "$ID" -- mkdir -p /opt/jaxels
pct push "$ID" "$COMPOSE" /opt/jaxels/compose.yaml
rm -f "$COMPOSE"

say "Downloading and starting Ollama, Whisper and Kokoro (a few GB, this takes a while)"
pct exec "$ID" -- bash -c 'cd /opt/jaxels && docker-compose pull && docker-compose up -d'

wait_for() { # url, name
  for _ in $(seq 1 90); do pct exec "$ID" -- curl -fsS -o /dev/null "$1" 2>/dev/null && return 0; sleep 2; done
  die "$2 did not start. Look with: pct exec $ID -- docker-compose -f /opt/jaxels/compose.yaml logs"
}
wait_for http://localhost:11434/api/tags Ollama
wait_for http://localhost:8000/v1/models Whisper
wait_for http://localhost:8880/health Kokoro

say "Downloading the thinking model $MODEL"
pct exec "$ID" -- bash -c "cd /opt/jaxels && docker-compose exec -T ollama ollama pull '$MODEL'"

say "Downloading the hearing model $WHISPER"
pct exec "$ID" -- curl -fsS -X POST "http://localhost:8000/v1/models/$WHISPER" >/dev/null \
  || echo "  (could not download $WHISPER through the API; jaxels' Check home server button will say if it is missing)"

say "Downloading the voice $VOICE"
pct exec "$ID" -- curl -fsS -X POST "http://localhost:8000/v1/models/$VOICE" >/dev/null   || echo "  (could not download $VOICE through the API; jaxels' Check home server button will say if it is missing)"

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
  Save, then press "Check home server". It should say Thinking, Hearing and Voice are ready.
  The Spot also takes its time from here (port 123) when your router blocks internet time.

  The container starts by itself when Proxmox starts. Tip: give it a fixed address in your router
  (DHCP reservation) so jaxels can always find it.
EOF
