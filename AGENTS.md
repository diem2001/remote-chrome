# AGENTS.md

remote-chrome runs four Chromium browsers ("slots") in one container. Each
has its own profile, CDP port and MCP server. People watch them on
http://localhost:6080. Overview: [README.md](./README.md), MCP setup:
[SETUP.md](./SETUP.md), internals: [docs/internals.md](./docs/internals.md).

## Using a browser slot

| Slot | CDP | MCP server |
|---|---|---|
| 1 | :9222 | `remote-chrome-slot1` |
| 2 | :9223 | `remote-chrome-slot2` |
| 3 | :9224 | `remote-chrome-slot3` |
| 4 | :9225 | `remote-chrome-slot4` |

1. `curl -s localhost:9230/claim` reserves a slot and names its MCP server.
2. Use only that server's tools.
3. `curl -s "localhost:9230/release?slot=N"` when done.

- Slots are shared with other sessions and agents on this machine. Always
  claim first, and use one slot per agent; parallel subagents on one slot
  interfere with each other.
- Release wipes the slot. Don't leave anything you need in it.
- A reserved slot with no CDP traffic for 15 minutes is released
  automatically. Don't park work in a slot.
- For logins that must stay: `claim?profile=NAME` (one slot at a time) or
  `claim?profile=NAME&copy=1` (throwaway copy). These slots are never
  released automatically.
- Keep the slot lean and close heavy tabs. `/status` shows memory and CPU
  per slot. The container has 3 CPUs and 6 GB in total.
- Never open the web page (:6080) or the stream (:6081) yourself. It takes
  the stream away from the person watching. Check visually with CDP
  screenshots instead.
- Screenshots as files (`take_screenshot` with `filePath`) only work under
  the MCP server's workspace directories or `$TMPDIR`. Save them to
  `screenshots/` here (git-ignored).
- `chrome-devtools-local` drives the real Chrome on the Mac, not a slot.
  Pick it deliberately.

Other calls: `unclaim?slot=N` (keep the tabs), `profiles`,
`expand?slot=N`, `collapse`, `status`.

## Working on this repo

- Start and stop with `docker compose up -d` / `down`, never
  `docker rm -f`. Check with `curl -s localhost:9230/status`.
- Restarting or recreating the container ends every slot. Someone may be
  watching or another agent may be working, so say so before you do it.
- Files under `container/` are built into the image. Apply changes with
  `docker compose up -d --build`, or without rebuilding via
  `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --force-recreate`.
  A merge to `main` publishes `ghcr.io/diem2001/remote-chrome:latest`.
- Chromium flags go in `container/spawner.py`, not in `CHROME_CLI` (flags
  with spaces get split).
- Don't kill a slot's Chromium directly; release and claim it instead.
- Slots run under XWayland so they can be tiled. Don't add the
  force-maximize rule back to `container/rc.xml`; it breaks tiling.
- Spawner log: `docker exec remote-chrome tail -f /config/spawner.log`.
