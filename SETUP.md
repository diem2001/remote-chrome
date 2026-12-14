# SETUP — remote-chrome MCP servers for Claude Code

Step-by-step instructions to wire the remote-chrome browser slots into Claude
Code. One `chrome-devtools-mcp` server per slot; the naming scheme is
**`remote-chrome-slotN`** (N = 1…4).

## Prerequisites

- The stack is running: `docker compose up -d` in this directory (or the
  image on its own, see README → Image). The base
  `docker-compose.yml` is self-contained; site-specific extras (e.g. attaching
  the slots to a shared reverse-proxy network) live in
  a git-ignored `docker-compose.override.yml` (see
  `docker-compose.override.example.yml`). If your override references an
  external network that doesn't exist yet, create it first
  (`docker network create <name>`) or start the stack that provides it.
- Health check — both must succeed:

  ```sh
  curl -s http://localhost:9230/status | jq .   # slot API (all four slots, cdp_alive)
  curl -s http://localhost:9222/json/version    # CDP of slot 1
  ```

## Register the MCP servers

Two ways. **Shared (recommended)** runs each MCP server once on the host and every
Claude Code session connects to it over HTTP. **Per session** lets every session
spawn its own copies, which costs about 37 MB per server per session: with 20
open sessions the five browser servers alone add up to ~100 node processes and
3–4 GB of RAM.

### Shared: one server per slot, via `tools/mcp-share`

[`tools/mcp-share`](./tools/mcp-share) starts one stdio MCP server and serves it to
any number of clients over Streamable HTTP; every client gets its own MCP session,
all of them forward to the one child. `mcp-share.mjs` itself is plain Node and runs
anywhere; only the "keep it running" part differs per OS.

#### macOS (LaunchAgents)

`launchd.sh` keeps each one running as a macOS LaunchAgent
(`~/Library/LaunchAgents/dev.mcp-share.<name>.plist`, log in
`~/Library/Logs/mcp-share/<name>.log`).

```sh
cd tools/mcp-share && npm install
W="--workspace=$HOME/projects"   # see "Workspace roots" below
for n in 1 2 3 4; do
  ./launchd.sh install remote-chrome-slot$n $((9250+n)) -- \
    npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:$((9221+n)) "$W" --usageStatistics=false
done
./launchd.sh install chrome-devtools-local 9255 -- npx -y chrome-devtools-mcp@latest "$W" --usageStatistics=false
./launchd.sh status
```

#### Linux (systemd)

One systemd template unit, one instance per slot (`mcp-share@1` … `@4`). Run this
from the repo root as the user that runs Claude Code (needs Node ≥ 20 and sudo);
it writes the unit with your user, paths and `PATH` filled in:

```sh
cd tools/mcp-share && npm install
sudo tee /etc/systemd/system/mcp-share@.service >/dev/null <<EOF
[Unit]
Description=mcp-share remote-chrome-slot%i (HTTP 127.0.0.1:925%i)
After=network-online.target docker.service

[Service]
User=$USER
WorkingDirectory=$HOME
Environment=HOME=$HOME
Environment=PATH=$PATH
ExecStart=/bin/bash -c "exec node $PWD/mcp-share.mjs --port \$((9250+%i)) --name remote-chrome-slot%i -- npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:\$((9221+%i)) --workspace=$HOME --usageStatistics=false"
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now mcp-share@{1..4}
for n in 1 2 3 4; do curl -s 127.0.0.1:$((9250+n))/healthz; echo; done
```

Log: `journalctl -u mcp-share@1`. Remove: `sudo systemctl disable --now mcp-share@{1..4}`
and delete the unit file. (No `chrome-devtools-local` here — that one is for a
desktop Chrome on a Mac.)

Then register them as HTTP servers (from the directory your sessions run in;
add `-s user` to make them available in every directory):

```sh
for n in 1 2 3 4; do
  claude mcp add --transport http remote-chrome-slot$n http://127.0.0.1:$((9250+n))/mcp
done
claude mcp add --transport http chrome-devtools-local http://127.0.0.1:9255/mcp
```

| Server | mcp-share port | CDP |
|---|---|---|
| `remote-chrome-slot1`…`4` | 9251…9254 | 9222…9225 |
| `chrome-devtools-local` | 9255 | own Chrome |

Notes:

- **Workspace roots.** A per-session server learns the session's directory as
  its workspace root; a shared server has no single session, so pass the roots
  explicitly with `--workspace=<dir>` (repeatable). `take_screenshot` with
  `filePath` only writes under those roots or `$TMPDIR` (`/var/folders/…/T` on
  macOS, `/tmp` on Linux). `--workspace` is no longer listed in
  `chrome-devtools-mcp --help` (1.15) but still works.
- **Sessions share a slot's server.** That is fine because each slot is claimed by
  one agent at a time (claim protocol below), and chrome-devtools-mcp routes
  page-scoped tools by `pageId`.
- If the child server dies, mcp-share exits and launchd/systemd restarts it; clients get a
  404 for their old session and re-initialize.
- Works for any stdio MCP server, not only chrome-devtools-mcp. `--env KEY`
  (before `--`) copies an environment variable into the plist (macOS).
- Remove (macOS): `./launchd.sh uninstall <name>` and `claude mcp remove <name>`.

### Per session (simple, more RAM)

```sh
claude mcp add remote-chrome-slot1 -- npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:9222
claude mcp add remote-chrome-slot2 -- npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:9223
claude mcp add remote-chrome-slot3 -- npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:9224
claude mcp add remote-chrome-slot4 -- npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:9225
claude mcp add chrome-devtools-local -- npx -y chrome-devtools-mcp@latest   # optional: real Chrome on the Mac
```

Notes (both ways):

- `--browserUrl` makes the MCP server attach to the already-running slot
  browser instead of spawning its own. If the stack is down, tool calls fail —
  start it first.
- Port mapping is fixed: slot N ⇔ host port `9221+N` (9222…9225).
- Use `-s user` instead of the default project scope if the servers should be
  available outside that directory as well.

## Verify

```sh
claude mcp list        # all four remote-chrome-slotN: ✔ Connected
tools/mcp-share/launchd.sh status   # shared setup: every service answers /healthz
```

In a running Claude Code session, run `/mcp` (or start a new session) so newly
registered servers are loaded. Smoke test: ask Claude to open a page via
`remote-chrome-slot1` and watch it live on the wall (http://localhost:6080).

## Usage contract (for sessions/agents)

1. `curl -s localhost:9230/claim` → reserves a free slot, response names the
   MCP server to use, e.g. `{"slot":2,...,"mcp":"remote-chrome-slot2"}`.
2. Drive the browser exclusively through that server's tools.
3. `curl -s "localhost:9230/release?slot=2"` when done — the slot is killed,
   its profile wiped and relaunched fresh for the next agent. Safety net:
   reserved slots without CDP traffic for 15 minutes (`IDLE_MINUTES` in
   docker-compose.yml) are auto-released.

Rules: one slot per concurrently driving agent (each MCP server has a single
selected-page cursor); never open the wall/stream pages (:6080/:6081) from an
agent — that steals the human viewer's stream. Screenshots saved as files
(`take_screenshot` with `filePath`) only work for paths under the MCP client's
workspace roots or the OS temp dir (`$TMPDIR`) — details in
[CLAUDE.md](./CLAUDE.md).

## Removal / rename

```sh
claude mcp remove remote-chrome-slot1   # etc.
```

The entries live in `~/.claude.json` under
`projects."<project root you registered from>".mcpServers` if manual edits are
ever needed.
