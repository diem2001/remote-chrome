# remote-chrome

Four Chromium browsers in one Docker container, for AI agents and people to
share. Each browser ("slot") has its own profile and its own DevTools (CDP)
port, so agents can drive them with `chrome-devtools-mcp`. A web page shows
all four live in a 2×2 grid, and you can click into any of them.

Built on [linuxserver/chromium](https://docs.linuxserver.io/images/docker-chromium/).
The image is `ghcr.io/diem2001/remote-chrome` (amd64 and arm64).

## Start

From this directory:

```sh
docker compose up -d
docker compose down     # stop; profiles stay in the volume
```

Or without the repo:

```sh
docker run -d --name remote-chrome --shm-size 2g \
  --security-opt seccomp=unconfined -v remote-chrome:/config \
  -p 127.0.0.1:6080:9230 -p 127.0.0.1:6081:3000 \
  -p 127.0.0.1:9222:9251 -p 127.0.0.1:9223:9252 \
  -p 127.0.0.1:9224:9253 -p 127.0.0.1:9225:9254 -p 127.0.0.1:9230:9230 \
  ghcr.io/diem2001/remote-chrome:latest
```

| Port | What |
|---|---|
| 6080 | Web page with all four browsers |
| 6081 | Plain Selkies stream (fallback) |
| 9222–9225 | CDP for slots 1–4 |
| 9230 | Slot API |

Keep the ports on `127.0.0.1`. CDP has no password and gives full control
over the browsers, including logged-in sessions.

## Using a slot

An agent reserves a slot, works in it, and gives it back:

```sh
curl -s localhost:9230/claim              # -> slot number and MCP server name
curl -s localhost:9230/release?slot=2     # close, wipe and restart the slot
```

After release the slot starts fresh, so nothing carries over to the next
agent. A reserved slot with no CDP traffic for 15 minutes is released
automatically (`IDLE_MINUTES`).

Use one slot per agent. Two agents on the same slot get in each other's way.
Agents shouldn't open the web page (6080 or 6081); that takes the stream
away from the person watching.

Other calls:

```sh
curl -s localhost:9230/status             # all slots, memory and CPU use
curl -s localhost:9230/unclaim?slot=2     # give the slot back, keep its tabs
curl -s localhost:9230/expand?slot=2      # show slot 2 large on the web page
curl -s localhost:9230/collapse           # back to the grid
```

To set up the MCP servers in Claude Code (`remote-chrome-slot1` … `4`), see
[SETUP.md](./SETUP.md).

## Staying logged in

Slots normally forget everything on release. For logins that should stay,
use a named profile:

```sh
curl -s "localhost:9230/claim?profile=instagram"          # open the profile
curl -s "localhost:9230/claim?profile=instagram&copy=1"   # a throwaway copy of it
curl -s localhost:9230/profiles                           # list profiles
```

A profile can be open in one slot at a time; use `copy=1` for a second one.
Profiles are kept in the volume until `docker compose down -v`. They are
stored unencrypted. To delete one:
`docker exec remote-chrome rm -rf /config/persistent/NAME`.

## Settings

Environment variables in `docker-compose.yml`:

| Variable | Default | |
|---|---|---|
| `IDLE_MINUTES` | 15 | release reserved slots after this long without CDP traffic |
| `SLOT_MEM_MB` | 3000 | restart a free slot that uses more memory |
| `HOST_RESOLVER_RULES` | | Chromium host mapping, see below |
| `TZ` | | time zone |

The container is limited to 3 CPUs and 6 GB of memory.

### Local dev domains

Domains that point to `127.0.0.1` on your machine don't work inside the
container. Attach the container to your reverse proxy's Docker network and
map the domains to the proxy, in `docker-compose.override.yml` (see
`docker-compose.override.example.yml`):

```yaml
environment:
  HOST_RESOLVER_RULES: "MAP *.dev.example my-reverse-proxy"
```

## Problems

- **Logs:** `docker exec remote-chrome tail -f /config/spawner.log`
- **Black web page:** close all tabs on ports 6080 and 6081 and open one new
  one.
- **Window gone:** release the slot and claim it again.
- **Videos crash with "Aw, Snap! SIGILL"** on M4/M5 Macs: add `arm64.nosme`
  to the Linux VM's kernel command line. Details in
  [docs/internals.md](./docs/internals.md).
- GL/GPU errors in `docker logs` are normal; Chromium renders without a GPU.

## Development

Everything under `container/` is part of the image. After a change:

```sh
docker compose up -d --build
```

To try changes without rebuilding, mount the files from the repo:

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --force-recreate
```

Both reset all reservations. A merge to `main` publishes a new image; it is
also rebuilt weekly for Chromium updates.

How it works inside: [docs/internals.md](./docs/internals.md).

## License

MIT
