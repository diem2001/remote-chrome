# remote-chrome: linuxserver/chromium plus the slot spawner, the labwc config
# and the fullscreen-in-window extension, baked in. Nothing from the repo
# needs to be mounted; docker-compose.dev.yml mounts container/ over these
# for live editing.
FROM lscr.io/linuxserver/chromium:latest

LABEL org.opencontainers.image.source="https://github.com/diem2001/remote-chrome" \
      org.opencontainers.image.description="Browser control room: four Chromium slots with their own CDP ports, tiled on one web panel" \
      org.opencontainers.image.licenses="MIT"

# wmctrl for the spawner's tiling (the compose file used to install it at
# every start via the lsio universal-package-install mod)
RUN apt-get update \
 && apt-get install -y --no-install-recommends wmctrl \
 && rm -rf /var/lib/apt/lists/*

COPY container/spawner.py /opt/spawner.py
COPY container/fullscreen-in-window/ /opt/fullscreen-in-window/
# The labwc session files live in the /config volume. They are kept here and
# copied over on every start (container/image-init.d), so a newer image also
# updates an existing volume.
COPY container/autostart container/rc.xml /defaults/remote-chrome/
COPY container/image-init.d/ container/cont-init.d/ /custom-cont-init.d/
RUN chmod 755 /custom-cont-init.d/* /defaults/remote-chrome/autostart

# Defaults from docker-compose.yml; see the comments there.
ENV SELKIES_IS_MANUAL_RESOLUTION_MODE=true \
    SELKIES_MANUAL_WIDTH=2880 \
    SELKIES_MANUAL_HEIGHT=1800 \
    SELKIES_SCALING_DPI=96 \
    SELKIES_FRAMERATE=8-30 \
    SELKIES_AUDIO_BITRATE=128000 \
    IDLE_MINUTES=15 \
    SLOT_MEM_MB=3000 \
    HOST_RESOLVER_RULES=

# 9230: wall page + slot API, 3000: raw Selkies UI, 9251-9254: CDP slots 1-4
EXPOSE 9230 3000 9251 9252 9253 9254
