# jaxels music (port 8890): YouTube Music search (ytmusicapi) and audio (yt-dlp, which needs deno for YouTube's player
# code). Both are updated each time the container starts, which fixes most breakage when YouTube changes something.
FROM python:3.12-slim
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno
RUN pip install --no-cache-dir "yt-dlp[default]" ytmusicapi && mkdir -p /data/yt-dlp
COPY app.py /app/app.py
EXPOSE 8890
CMD ["sh", "-c", "pip install -q --no-cache-dir -U 'yt-dlp[default]' ytmusicapi >/dev/null 2>&1 || echo 'could not update yt-dlp (no internet?)'; exec python -u /app/app.py"]
