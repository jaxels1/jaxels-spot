#!/usr/bin/env bash
# jaxels: adds music (YouTube Music, port 8890) to the "spot" container that setup-proxmox.sh made.
# Run it as root in the Proxmox host's Shell. It touches nothing else: Ollama, Whisper, Piper and search keep running.
# The block of letters below is music/app.py and music/Dockerfile (next to this file), packed so the paste stays short;
# tools/pack_music.py writes it. Running setup-proxmox.sh again later also works; it takes this music service over.
#
# To paste it into the Shell instead of copying the file, paste everything from "bash <<'JAXELS'" to "JAXELS":
# a script pasted straight into a shell would close the Shell on its first error.
bash <<'JAXELS'
set -euo pipefail
ID=$(pct list | awk 'NR > 1 && $NF == "spot" { print $1; exit }')
[ -n "$ID" ] || { echo "No container named spot. Run setup-proxmox.sh instead."; exit 1; }
pct status "$ID" | grep -q running || pct start "$ID"
echo "==> Adding music to container $ID"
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
pct exec "$ID" -- bash -c '
  set -e; NEW=$(mktemp -d); tar xzf /tmp/jaxels-music.tgz -C "$NEW"; rm -f /tmp/jaxels-music.tgz; mkdir -p /opt/jaxels/music
  # The music container already there (made by this script or by setup-proxmox.sh), if any.
  HAVE=$(docker ps -a --filter publish=8890 --format "{{.Names}}" | head -n 1)
  swap() {
    # Only the code changed: it goes into the container as it is and the service restarts. Nothing is downloaded, so
    # this works with the server offline. (Without the internet the start takes a minute or two longer: the service
    # first tries to update yt-dlp, gives up, and runs with the one it has.)
    cp "$NEW/app.py" "$NEW/Dockerfile" /opt/jaxels/music/
    docker cp /opt/jaxels/music/app.py "$HAVE":/app/app.py
    docker restart "$HAVE" >/dev/null
  }
  build() {
    cp "$NEW/app.py" "$NEW/Dockerfile" /opt/jaxels/music/
    if grep -q "^  music:" /opt/jaxels/compose.yaml 2>/dev/null; then
      (cd /opt/jaxels && docker-compose build --pull music && docker-compose up -d music)
    else
      docker build -q --pull -t jaxels-music /opt/jaxels/music >/dev/null &&
      { docker rm -f jaxels-music >/dev/null 2>&1 || true; docker run -d --name jaxels-music --restart unless-stopped -p 8890:8890 -v jaxels-music:/data jaxels-music >/dev/null; }
    fi
  }
  if [ -n "$HAVE" ] && cmp -s "$NEW/Dockerfile" /opt/jaxels/music/Dockerfile; then
    echo "==> Updating the music service (no download needed)"
    swap
  elif [ -n "$HAVE" ]; then
    echo "==> Rebuilding the music service (its recipe changed: this needs the internet)"
    cp /opt/jaxels/music/Dockerfile "$NEW/Dockerfile.old" 2>/dev/null || true
    if ! build; then
      echo "==> Could not rebuild (no internet?): updating its code only. Run this again online for the rest."
      swap
      # The old recipe stays on record, so the next run still sees the change and rebuilds.
      if [ -f "$NEW/Dockerfile.old" ]; then cp "$NEW/Dockerfile.old" /opt/jaxels/music/Dockerfile; else rm -f /opt/jaxels/music/Dockerfile; fi
    fi
  else
    echo "==> Building the music service (a few minutes; the first time needs the internet)"
    build || { echo "==> The build failed. The first install downloads Python, yt-dlp and ytmusicapi: run this again with the server online."; exit 1; }
  fi
  rm -rf "$NEW"
  for _ in $(seq 1 150); do curl -fsS -o /dev/null http://localhost:8890/health 2>/dev/null && break; sleep 2; done
  if curl -fsS http://localhost:8890/health 2>/dev/null | grep -q "\"ok\": true"; then
    echo "==> Music is ready on port 8890."
  else
    echo "==> Music did not answer yet. Look with: docker logs ${HAVE:-jaxels-music}"; exit 1
  fi'
echo "    Say \"play\" and a song, an artist or a kind of music to the Spot."
JAXELS
