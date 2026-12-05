# jaxels home server

jaxels normally uses Gemini to hear you, think and speak. With a home server set, it switches to the home server
by itself when the internet is down, or when Gemini fails or runs out of quota, and goes back to Gemini a minute
later (15 minutes after a quota error). Nothing to press.

A switch decides this: **Auto** (the above), **Local** (always the home server, even when Gemini works) or **Cloud**
(never the home server). It is in the Spot's pull-down menu, under Settings and Power, and in the settings page under
Connections, Home server. Web searches still go out to the internet on Local.

The home server runs three free programs, all on the CPU (no GPU needed):

| Part | Program | Port |
|---|---|---|
| Thinking | Ollama with `granite4:tiny-h` | 11434 |
| Hearing | Speaches (Whisper) with `Systran/faster-distil-whisper-small.en` | 8000 |
| Voice | Kokoro, voice `am_michael` | 8880 |

It needs to be on the same network as the Spot, always on, with Docker, and about 12 GB of disk.
Setup needs the internet once, to download the programs and models (a few GB).

## On Proxmox: a container for it

Give it its own container (LXC), next to whatever else the host runs. A container's memory is a limit, not a
reservation, so it only uses what the models need (about 6–7 GB with `granite4:tiny-h` loaded).

1. In the Proxmox web page, on the host's `local` storage: **CT Templates → Templates → debian-12-standard → Download**.
2. **Create CT**: hostname `jaxels-home`, unprivileged, the Debian 12 template, disk 30 GB, 4 cores, memory 10240 MB,
   swap 1024 MB, network `vmbr0` with DHCP. Before finishing, untick "Start after created".
3. Select the container, **Options → Features**, tick **nesting** (Docker needs it). Start the container.
4. In the container's **Console**, log in as root and install Docker and the setup file:

   ```sh
   apt update && apt install -y docker.io docker-compose curl
   mkdir -p /opt/jaxels && cd /opt/jaxels
   curl -fsSLO https://raw.githubusercontent.com/jaxels1/jaxels-spot/main/jaxels-spot/home-server/compose.yaml
   ```

   Debian's Docker uses `docker-compose` (with a dash) in the steps below.
5. Continue with **Set up** below, inside the container. The address jaxels needs is the container's own
   (`hostname -I` in the container), not the Proxmox host's.

## Set up

1. Copy `compose.yaml` from this folder to the server, open a terminal in its folder and start everything:

   ```sh
   docker compose up -d
   ```

2. Download the two models (once):

   ```sh
   docker compose exec ollama ollama pull granite4:tiny-h
   curl -X POST http://localhost:8000/v1/models/Systran/faster-distil-whisper-small.en
   ```

   Kokoro downloads nothing more: its voices are inside it.

3. If the server has a firewall, let the Spot's network reach the three ports. On Linux with ufw:

   ```sh
   sudo ufw allow from 192.168.1.0/24 to any port 11434,8000,8880 proto tcp
   ```

   On Windows (PowerShell as administrator):

   ```powershell
   New-NetFirewallRule -DisplayName "jaxels home server" -Direction Inbound -Protocol TCP -LocalPort 11434,8000,8880 -RemoteAddress 192.168.1.0/24 -Profile Private -Action Allow
   ```

   Use your own network's range if it is not 192.168.1.0/24 (the Spot's address is in Android Settings, Wi-Fi).

4. Find the server's address: `hostname -I` on Linux, `ipconfig` on Windows.

5. On your phone, open jaxels' settings, Connections, Home server: enter the address, Save, then **Check home server**.
   It should say Thinking: ready · Hearing: ready · Voice: ready.

6. Optional, if your router blocks internet time (NTP): the Spot forgets the date when unplugged and then asks the
   home server for the time instead. `setup-proxmox.sh` sets this up. Elsewhere, install `chrony` on the server and
   add `allow 192.168.0.0/16` and `local stratum 8` to its configuration (UDP port 123).

## Choices

- **Voice:** any Kokoro voice. Male: `am_michael`, `am_adam`, `am_onyx`, `am_puck`, `am_echo`, `am_eric`, `am_liam`, `am_fenrir`.
  Female: `af_heart`, `af_bella`, `af_nicole`, `af_sky`. British: `bm_george`, `bm_lewis`, `bf_emma`.
- **Thinking model:** `granite4:tiny-h` (about 4 GB of RAM while loaded) is a mixture of experts: it uses only about
  1B of its 7B weights per word, so on a CPU it answers in about a second once warm, and calls jaxels' tools reliably.
  It is a small model, though, and sometimes slips on simple sums. `qwen3:8b` (about 6 GB) is smarter but answers
  about five times slower; pull it like the first one and enter it under Models.
- To use the home server's voice all the time (not only as a backup), choose Voice, Speech service, LAN Kokoro, with
  `http://<server address>:8880/v1`.

## Updating

```sh
docker compose pull && docker compose up -d
```
