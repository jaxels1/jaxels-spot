#!/usr/bin/env bash
# jaxels: keeps the home server's hearing (Whisper, in Speaches) working while the internet is down. On 5 December 2026,
# with the internet blocked, Whisper stopped answering: a request waited 7 minutes and got nothing, while the Piper
# voice, Ollama, search and music on the same server answered at once (measured from the Spot). Speaches loads a
# Whisper model again when it was unused for 5 minutes, and that load can ask the internet (Hugging Face) for updates
# first; loading a Piper voice does not. Run it as root in the Proxmox host's Shell. It changes only Speaches, in the
# "spot" container:
#   - the Whisper model stays loaded (STT_MODEL_TTL=-1): no new load after a quiet spell;
#   - Speaches uses only the models it has already downloaded (HF_HUB_OFFLINE=1): a load never waits on the internet;
#   - Speaches restarts with these settings, from the image it already has (nothing is downloaded); then it loads the
#     model and times two transcriptions of one second of silence.
# Run again any time Whisper stops answering: it restarts Speaches each time.
# To download another Speaches model later, in the container: cd /opt/jaxels; JAXELS_SPEECH_OFFLINE=0 docker-compose
# up -d whisper; download it; docker-compose up -d whisper.
#
# To paste it into the Shell instead of copying the file, paste everything from "bash <<'JAXELS'" to "JAXELS".
bash <<'JAXELS'
set -euo pipefail
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
[ -n "$ID" ] || { echo "No container named spot. Run setup-proxmox.sh instead."; exit 1; }
pct status "$ID" | grep -q running || pct start "$ID"
WHISPER=${WHISPER:-Systran/faster-whisper-base.en}

echo "==> Speaches: keep the Whisper model loaded, and use only downloaded models"
pct exec "$ID" -- bash -c 'set -e; f=/opt/jaxels/compose.yaml
  [ -f "$f" ] || { echo "There is no $f. Was this home server set up with setup-proxmox.sh?"; exit 1; }
  if ! grep -q "STT_MODEL_TTL" "$f"; then
    cp "$f" "$f.before-fix-speech"
    sed -i "s#^\( *\)image: ghcr.io/speaches-ai/speaches:.*#&\n\1environment:\n\1  STT_MODEL_TTL: \"-1\"\n\1  HF_HUB_OFFLINE: \"\${JAXELS_SPEECH_OFFLINE:-1}\"#" "$f"
    grep -q "STT_MODEL_TTL" "$f" || { echo "Could not change $f"; exit 1; }
    cd /opt/jaxels
    docker-compose config -q || { echo "The changed $f does not read right: put back as it was"; cp "$f.before-fix-speech" "$f"; exit 1; }
  fi'

echo "==> Restarting Speaches (from the image it has: nothing is downloaded)"
pct exec "$ID" -- bash -c 'cd /opt/jaxels && docker-compose up -d --force-recreate whisper'

up() { for _ in $(seq 1 60); do pct exec "$ID" -- curl -fsS -m 5 -o /dev/null http://localhost:8000/health 2>/dev/null && return 0; sleep 2; done; return 1; }
if ! up; then
  echo "    Speaches did not start. Its last lines:"
  pct exec "$ID" -- bash -c 'cd /opt/jaxels && docker-compose logs --tail 30 whisper' || true
  if pct exec "$ID" -- test -f /opt/jaxels/compose.yaml.before-fix-speech; then
    echo "==> Putting Speaches back as it was, and restarting it"
    pct exec "$ID" -- bash -c 'cd /opt/jaxels && cp compose.yaml.before-fix-speech compose.yaml && docker-compose up -d --force-recreate whisper'
    up && echo "    Speaches is back as it was (restarted)." || echo "    Speaches still does not start."
  fi
  exit 1
fi

echo "==> Loading $WHISPER, then timing two transcriptions of 1 s of silence"
pct exec "$ID" -- env WHISPER="$WHISPER" bash -c 'set -e; wav=/tmp/jaxels-silence.wav
  { printf "RIFF\x24\x7d\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\x3e\x00\x00\x00\x7d\x00\x00\x02\x00\x10\x00data\x00\x7d\x00\x00"; head -c 32000 /dev/zero; } > "$wav"
  ask() { curl -s -m 180 -o /dev/null -w "%{http_code} in %{time_total} s" -F "file=@$wav" -F "model=$WHISPER" http://localhost:8000/v1/audio/transcriptions || true; }
  first=$(ask); echo "    first (loads the model): HTTP $first"
  again=$(ask); echo "    again (model loaded):    HTTP $again"
  rm -f "$wav"
  case "$again" in 200*) echo "==> Whisper answers. jaxels can hear again.";;
    *) echo "==> Whisper still does not answer. Its last lines:"; cd /opt/jaxels; docker-compose logs --tail 30 whisper; exit 1;; esac'
JAXELS
