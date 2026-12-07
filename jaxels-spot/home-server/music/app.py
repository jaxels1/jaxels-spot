"""jaxels music: plays songs from YouTube Music on the Echo Spot, the way an Echo's "play ..." does.

Runs on the home server (port 8890). The Spot's jaxels asks it, and only it plays the sound:
  GET /health             {"ok": true, "yt_dlp": "...", "ytmusicapi": "..."}
  GET /find?q=...         the best match for what was asked (a song, an artist, an album or a playlist) and a radio of
                          songs like it after it: {"tracks": [{"id", "title", "artist", "seconds"}, ...]}
  GET /radio?id=VIDEO     more songs like this one (when the queue runs low)
  GET /prepare?id=VIDEO   finds the song's audio now, so it starts at once when its turn comes
  GET /audio/VIDEO        the song's audio (m4a), passed through as it downloads; seeking (Range) works
  GET /art/VIDEO          the song's cover (JPEG), for the Spot's player
  GET /lyrics?id=VIDEO    the song's lyrics: {"synced": true/false, "source": "...", "lines": [{"t": ms, "end": ms,
                          "text": "..."}]}; t and end are null when only the words are known. Empty lines: none found.

Searching uses ytmusicapi (YouTube Music's own search and radio, no account). The audio address comes from yt-dlp,
which keeps up with YouTube's changes: the container updates both each time it starts.

Relay: while the Spot's jaxels gets its internet through a computer on USB (its Internet setting), it names a port on
the Spot with each request (X-Jaxels-Relay: http://<the Spot's address>:<port>), and everything this service fetches
for that request goes through it. Only an address on this network is taken.
"""
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version

import yt_dlp
from ytmusicapi import YTMusic

PORT = 8890
VIDEO = re.compile(r"^[A-Za-z0-9_-]{11}$")
QUEUE = 25

music = YTMusic()
music_lock = threading.Lock()  # one search at a time: ytmusicapi shares one web session

# The relay this request asked for ('' for this server's own internet): set per request (and passed to its threads).
relay_now = threading.local()
LAN_RELAY = re.compile(r"^http://(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}:\d{1,5}$")


def relay():
    return getattr(relay_now, "url", "")


def ytm():
    """YouTube Music, through the relay when there is one. Call it holding music_lock."""
    via = relay()
    music.proxies = {"http": via, "https": via} if via else None
    return music


def opener():
    via = relay()
    return urllib.request.build_opener(urllib.request.ProxyHandler({"http": via, "https": via} if via else {}))


def artists(item):
    names = [a.get("name", "") for a in item.get("artists") or [] if a.get("name")]
    return " & ".join(names[:2]) if names else item.get("author") or ""


def seconds(item):
    if item.get("duration_seconds"):
        return int(item["duration_seconds"])
    parts = str(item.get("length") or item.get("duration") or "").split(":")
    try:
        total = 0
        for part in parts:
            total = total * 60 + int(part)
        return total
    except ValueError:
        return 0


# Covers seen in search and radio answers, by song: YouTube Music's own square art, asked for at 400 px.
covers, covers_lock = {}, threading.Lock()


def remember_cover(item):
    pictures = [t.get("url") for t in item.get("thumbnails") or item.get("thumbnail") or [] if isinstance(t, dict) and t.get("url")]
    if not pictures:
        return
    url = re.sub(r"=w\d+-h\d+", "=w400-h400", pictures[-1])
    with covers_lock:
        if len(covers) > 5000:
            covers.clear()
        covers[item["videoId"]] = url


def track(item):
    remember_cover(item)
    return {"id": item["videoId"], "title": item.get("title") or "", "artist": artists(item), "seconds": seconds(item)}


def tracks(items, skip=()):
    seen, out = set(skip), []
    for item in items or []:
        video = item.get("videoId")
        if video and VIDEO.match(video) and video not in seen:
            seen.add(video)
            out.append(track(item))
    return out


def watch(**kwargs):
    with music_lock:
        return ytm().get_watch_playlist(limit=QUEUE, **kwargs).get("tracks") or []


def radio(video):
    return tracks(watch(videoId=video, radio=True), skip=[video])


def find(query):
    """The best match first, then songs like it. An artist plays their radio; an album or playlist plays in order.
    Anything that does not work out (YouTube Music's answers vary) falls back to the best song and its radio."""
    with music_lock:
        results = ytm().search(query, limit=10)
    top = next((r for r in results if r.get("category") == "Top result"), results[0] if results else None) or {}
    try:
        found = top_match(top)
        if found:
            return found
    except Exception as error:  # noqa: BLE001 - fall back to a song search
        print(f"find {top.get('resultType')}: {error}", flush=True)
    with music_lock:
        songs = ytm().search(query, filter="songs", limit=5)
    if not songs:
        return []
    first = track(songs[0])
    return [first] + radio(first["id"])


def top_match(top):
    kind, browse = top.get("resultType"), str(top.get("browseId") or "")
    if kind in ("song", "video") and top.get("videoId"):
        first = track(top)
        return [first] + radio(first["id"])
    if kind == "artist" and browse:
        with music_lock:
            artist = ytm().get_artist(browse)
        playlist = artist.get("radioId") or artist.get("shuffleId")
        return tracks(watch(playlistId=playlist)) if playlist else []
    if kind == "album" and browse.startswith("MPRE"):
        with music_lock:
            album = ytm().get_album(browse)
        return tracks(watch(playlistId=album["audioPlaylistId"])) if album.get("audioPlaylistId") else []
    playlist = top.get("playlistId") or (browse[2:] if browse.startswith("VL") else "")
    if kind in ("playlist", "album") and playlist:
        return tracks(watch(playlistId=playlist))
    return []


# ---- lyrics ------------------------------------------------------------------------------------------------------
# YouTube Music's own lyrics first, timed line by line when it has the timing (from the song's watch page), then
# LRCLIB (lrclib.net: free, no key; asked by title, artist and length), then either one's words without timing.
LRCLIB = "https://lrclib.net/api/get"
AGENT = "jaxels music (https://github.com/jaxels1/jaxels-spot)"
lyrics_cache, lyrics_lock = {}, threading.Lock()
LRC_LINE = re.compile(r"^\[(\d+):(\d+(?:\.\d+)?)\](.*)$")


def plain_lines(text):
    return [{"t": None, "end": None, "text": line.strip()} for line in str(text or "").splitlines() if line.strip()]


def sung(text):
    """A line with words in it (not an empty line or a lone music note)."""
    return bool(re.sub(r"[\s♪♫♬]", "", text or ""))


def from_lrclib(title, artist, length):
    title = re.sub(r"\s*[(\[](?:feat|ft|with|official|lyric|audio|video|remaster)[^)\]]*[)\]]", "", title, flags=re.I)
    title = re.sub(r"\s+-\s+.*(?:remaster|version|edit|mix|live).*$", "", title, flags=re.I).strip()
    artist = re.split(r"\s*,\s*|\s+(?:&|feat\.?|ft\.?|x)\s+", artist, maxsplit=1, flags=re.I)[0].strip()
    if not title or not artist:
        return None
    query = {"track_name": title, "artist_name": artist}
    if length:
        query["duration"] = str(int(length))
    try:
        request = urllib.request.Request(f"{LRCLIB}?{urllib.parse.urlencode(query)}", headers={"User-Agent": AGENT})
        with opener().open(request, timeout=8) as answer:
            found = json.loads(answer.read(2_000_000))
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise
    lines = []
    for raw in str(found.get("syncedLyrics") or "").splitlines():
        match = LRC_LINE.match(raw.strip())
        if match and sung(match.group(3)):
            lines.append({"t": round((int(match.group(1)) * 60 + float(match.group(2))) * 1000), "end": None, "text": match.group(3).strip()})
    if lines:
        return {"synced": True, "source": "LRCLIB", "lines": lines}
    words = plain_lines(found.get("plainLyrics"))
    return {"synced": False, "source": "LRCLIB", "lines": words} if words else None


def lyrics_for(video):
    with lyrics_lock:
        if video in lyrics_cache:
            return lyrics_cache[video]
    untimed, about, failed = None, {}, False
    try:
        with music_lock:
            page = ytm().get_watch_playlist(videoId=video, limit=1)
        first = (page.get("tracks") or [{}])[0]
        about = {"title": first.get("title") or "", "artist": artists(first), "length": seconds(first)}
        if page.get("lyrics"):
            with music_lock:
                found = ytm().get_lyrics(page["lyrics"], timestamps=True)
            source = re.sub(r"^Source:\s*", "", str((found or {}).get("source") or "YouTube Music"))
            if found and found.get("hasTimestamps"):
                lines = [{"t": line.start_time, "end": line.end_time, "text": line.text.strip()} for line in found["lyrics"] if sung(line.text)]
                if lines:
                    return keep(video, {"synced": True, "source": source, "lines": lines})
            elif found and found.get("lyrics"):
                untimed = {"synced": False, "source": source, "lines": plain_lines(found["lyrics"])}
    except Exception as error:  # noqa: BLE001 - LRCLIB may still have them
        print(f"lyrics {video}: {error}", flush=True)
        failed = True
    try:
        found = from_lrclib(about.get("title", ""), about.get("artist", ""), about.get("length", 0))
        if found and (found["synced"] or not untimed):
            return keep(video, found)
    except Exception as error:  # noqa: BLE001 - not kept, so it is tried again next time
        print(f"lrclib {video}: {error}", flush=True)
        return untimed or {"synced": False, "source": "", "lines": []}
    # "No lyrics" is kept only when YouTube Music answered: after a failure (no internet for a moment) it is asked again.
    if failed and not untimed:
        return {"synced": False, "source": "", "lines": []}
    return keep(video, untimed or {"synced": False, "source": "", "lines": []})


def keep(video, lyrics):
    with lyrics_lock:
        if len(lyrics_cache) > 500:
            lyrics_cache.clear()
        lyrics_cache[video] = lyrics
    return lyrics


# ---- audio -----------------------------------------------------------------------------------------------------
sources, sources_lock = {}, threading.Lock()


def resolve(video, fresh=False):
    """The song's audio address from yt-dlp, kept until shortly before YouTube's address expires (about 6 hours)."""
    with sources_lock:
        known = sources.get(video)
    # An address YouTube gave works only from where it was asked: a change of relay asks again.
    if known and not fresh and known["until"] > time.time() and known.get("via", "") == relay():
        return known
    options = {"format": "bestaudio[ext=m4a]/bestaudio", "quiet": True, "no_warnings": True, "noplaylist": True,
               "skip_download": True, "cachedir": "/data/yt-dlp", "proxy": relay()}
    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(f"https://www.youtube.com/watch?v={video}", download=False)
    url = info.get("url")
    if not url:
        raise RuntimeError("no audio found")
    expire = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("expire", [""])[0]
    until = min(int(expire) - 600 if expire.isdigit() else 1e12, time.time() + 4 * 3600)
    mime = {"m4a": "audio/mp4", "webm": "audio/webm", "mp3": "audio/mpeg"}.get(info.get("ext"), "application/octet-stream")
    source = {"url": url, "headers": dict(info.get("http_headers") or {}), "mime": mime, "until": until, "via": relay()}
    with sources_lock:
        for old in [key for key, value in sources.items() if value["until"] < time.time()]:
            del sources[old]
        sources[video] = source
    return source


def prepare(video):
    """Finds the song's audio and lyrics now, so both are ready when its turn comes."""
    via = relay()

    def run():
        relay_now.url = via
        _quietly(resolve, video)
        _quietly(lyrics_for, video)
    threading.Thread(target=run, daemon=True).start()


def _quietly(fn, *args):
    try:
        fn(*args)
    except Exception as error:  # noqa: BLE001 - a song that cannot be prepared is tried again when it plays
        print(f"prepare {args}: {error}", flush=True)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "jaxels-music"

    def log_message(self, fmt, *args):  # the address only, never the song
        pass

    def reply(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802 - the name http.server calls
        url = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(url.query)
        given = (query.get("q") or query.get("id") or [""])[0].strip()
        asked = (self.headers.get("X-Jaxels-Relay") or "").strip()
        relay_now.url = asked if LAN_RELAY.match(asked) else ""
        try:
            if url.path == "/health":
                return self.reply(200, {"ok": True, "yt_dlp": version("yt-dlp"), "ytmusicapi": version("ytmusicapi")})
            if url.path == "/find":
                if not given or len(given) > 200:
                    return self.reply(400, {"error": "say what to play"})
                found = find(given)
                if found:
                    prepare(found[0]["id"])
                return self.reply(200, {"tracks": found})
            if url.path == "/lyrics":
                if not VIDEO.match(given):
                    return self.reply(400, {"error": "bad song id"})
                return self.reply(200, lyrics_for(given))
            if url.path in ("/radio", "/prepare"):
                if not VIDEO.match(given):
                    return self.reply(400, {"error": "bad song id"})
                if url.path == "/prepare":
                    prepare(given)
                    return self.reply(200, {})
                return self.reply(200, {"tracks": radio(given)})
            if url.path.startswith("/art/") and VIDEO.match(url.path[5:]):
                return self.cover(url.path[5:])
            if url.path.startswith("/audio/") and VIDEO.match(url.path[7:]):
                return self.audio(url.path[7:])
            return self.reply(404, {"error": "unknown address"})
        except (BrokenPipeError, ConnectionResetError):
            return None
        except Exception as error:  # noqa: BLE001 - the Spot shows the reason
            print(f"{url.path}: {error}", flush=True)
            message = re.sub(r"\x1b\[[0-9;]*m", "", str(error)).replace("ERROR: ", "")[:300]
            try:
                return self.reply(502, {"error": message})
            except OSError:
                return None

    def cover(self, video):
        with covers_lock:
            known = covers.get(video)
        # Without YouTube Music's square art, the video's own picture (4:3; the player crops it).
        for url in [known, f"https://i.ytimg.com/vi/{video}/hqdefault.jpg"]:
            if not url or not url.startswith("https://"):
                continue
            try:
                with opener().open(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=10) as answer:
                    data = answer.read(2_000_000)
                    kind = answer.headers.get("Content-Type", "image/jpeg")
            except (urllib.error.URLError, TimeoutError):
                continue
            if not kind.startswith("image/"):
                continue
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "max-age=86400")
            self.end_headers()
            self.wfile.write(data)
            return
        self.reply(404, {"error": "no cover"})

    def audio(self, video):
        # YouTube can refuse a song's address for the first seconds after it was given (HTTP 403; measured through the
        # relay on 5 December 2026: refused at once, played when asked again seconds later). So after a refusal the same address is
        # tried again after a moment, then a fresh one, also after a moment. (fresh address?, seconds to wait first)
        plan = [(False, 0), (False, 2), (True, 2), (False, 3)]
        for attempt, (fresh, wait) in enumerate(plan):
            source = resolve(video, fresh=fresh)
            if wait:
                time.sleep(wait)
            headers = {**source["headers"]}
            if self.headers.get("Range"):
                headers["Range"] = self.headers["Range"]
            try:
                upstream = opener().open(urllib.request.Request(source["url"], headers=headers), timeout=20)
                break
            except urllib.error.HTTPError as error:
                # An address YouTube no longer accepts (expired, tied to another session, or refused for a moment):
                # try again as planned above.
                if error.code in (403, 410) and attempt < len(plan) - 1:
                    continue
                if error.code == 416:
                    self.send_response(416)
                    self.send_header("Content-Range", error.headers.get("Content-Range", "bytes */0"))
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                raise RuntimeError(f"YouTube answered HTTP {error.code}") from None
        with upstream:
            self.send_response(upstream.status)
            self.send_header("Content-Type", source["mime"])
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-store")
            for name in ("Content-Length", "Content-Range"):
                if upstream.headers.get(name):
                    self.send_header(name, upstream.headers[name])
            self.end_headers()
            while True:
                chunk = upstream.read(64 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    print(f"jaxels music on port {PORT} (yt-dlp {version('yt-dlp')}, ytmusicapi {version('ytmusicapi')})", flush=True)
    server.serve_forever()
