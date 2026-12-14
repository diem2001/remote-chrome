#!/bin/bash
# Records the demo video (docs/media/hero.gif comes from it).
# Starts its own container on other ports (wall 16080, CDP 19222-19225,
# API 19230), so a running remote-chrome is not touched. Needs Docker, Node 22+,
# ffmpeg and Google Chrome (macOS path in cdp.mjs). Output: tools/demo/out/
# With ELEVENLABS_API_KEY set (e.g. `set -a; . ~/.config/elevenlabs/env`), it
# also produces demo-voiceover.mp4: voice and sound effects first (the
# recording holds each beat for its line), then music of matching length.
set -euo pipefail
cd "$(dirname "$0")"
IMAGE=${IMAGE:-ghcr.io/diem2001/remote-chrome:latest}

docker run -d --name rc-demo --shm-size 2g --security-opt seccomp=unconfined \
  --cpus 3 --memory 5g -e PUID=1000 -e PGID=1000 -e TZ=Europe/Berlin \
  -e "HOST_RESOLVER_RULES=MAP *.example 127.0.0.1" \
  -v rc-demo-config:/config -v "$PWD/pages:/demo-pages:ro" \
  -p 127.0.0.1:16080:9230 -p 127.0.0.1:19222:9251 -p 127.0.0.1:19223:9252 \
  -p 127.0.0.1:19224:9253 -p 127.0.0.1:19225:9254 -p 127.0.0.1:19230:9230 \
  "$IMAGE" >/dev/null
trap 'docker rm -f rc-demo >/dev/null; docker volume rm rc-demo-config >/dev/null' EXIT
until curl -sf 127.0.0.1:19230/status >/dev/null; do sleep 2; done
# the fictional shop and app, as http://shop.example and http://app.example
docker exec -d rc-demo /lsiopy/bin/python3 /demo-pages/serve.py

mkdir -p out
if [ -n "${ELEVENLABS_API_KEY:-}" ] && [ ! -f out/vo.json ]; then python3 -I voiceover.py vo; python3 -I voiceover.py sfx; fi
node demo.mjs
ffmpeg -y -loglevel error -f concat -safe 0 -i out/frames.txt \
  -vf "fps=30,format=yuv420p" -c:v libx264 -preset slow -crf 20 -movflags +faststart out/demo.mp4
ffmpeg -y -loglevel error -ss 21 -t 16 -i out/demo.mp4 \
  -vf "fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" \
  out/hero.gif
if [ -n "${ELEVENLABS_API_KEY:-}" ]; then
  ms=$(ffprobe -v error -show_entries format=duration -of csv=p=0 out/demo.mp4 | awk '{printf "%d", ($1 + 1.5) * 1000}')
  python3 -I voiceover.py "music:$ms"
  python3 -I mix.py
fi
echo "done: $PWD/out/"

