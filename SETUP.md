# Setting up the MCP servers

Each slot gets its own `chrome-devtools-mcp` server in Claude Code, named
`remote-chrome-slot1` to `remote-chrome-slot4`.

First start remote-chrome (see [README](./README.md)) and check that it
answers:

```sh
curl -s localhost:9230/status       # all four slots
curl -s localhost:9222/json/version  # CDP of slot 1
```

There are two ways to register the servers:

- **Shared** (recommended): each server runs once on your machine and all
  Claude Code sessions use it.
- **Per session**: simpler, but every session starts its own servers, about
  37 MB each. With 20 sessions that's 3–4 GB.

## Shared

[`tools/mcp-share`](./tools/mcp-share) runs an MCP server once and makes it
available over HTTP to any number of sessions. Install it as a background
service, then register it in Claude Code.

### macOS

```sh
cd tools/mcp-share && npm install
W="--workspace=$HOME/projects"   # where screenshots may be saved, see below
for n in 1 2 3 4; do
  ./launchd.sh install remote-chrome-slot$n $((9250+n)) -- \
    npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:$((9221+n)) "$W" --usageStatistics=false
done
./launchd.sh status
```

This creates one LaunchAgent per slot. Logs are in
`~/Library/Logs/mcp-share/`. To remove one: `./launchd.sh uninstall <name>`.

Optionally, a server for your normal Chrome on the Mac:

```sh
./launchd.sh install chrome-devtools-local 9255 -- npx -y chrome-devtools-mcp@latest "$W" --usageStatistics=false
```

### Linux

Needs Node 20 or newer and sudo. Run as the user that runs Claude Code:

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

Logs: `journalctl -u mcp-share@1`. To remove:
`sudo systemctl disable --now mcp-share@{1..4}` and delete the unit file.

### Register in Claude Code

Run this in the directory your sessions work in, or add `-s user` to make
the servers available everywhere:

```sh
for n in 1 2 3 4; do
  claude mcp add --transport http remote-chrome-slot$n http://127.0.0.1:$((9250+n))/mcp
done
claude mcp add --transport http chrome-devtools-local http://127.0.0.1:9255/mcp   # only if installed
```

| Server | mcp-share port | CDP port |
|---|---|---|
| `remote-chrome-slot1` … `4` | 9251 … 9254 | 9222 … 9225 |
| `chrome-devtools-local` | 9255 | your own Chrome |

Good to know:

- **Screenshots as files** (`take_screenshot` with `filePath`) can only be
  saved under the `--workspace` directories or the temp directory
  (`$TMPDIR`). You can pass `--workspace` more than once. It's missing from
  `chrome-devtools-mcp --help` but still works.
- If a server crashes, launchd or systemd restarts it. Sessions reconnect on
  their own.
- `mcp-share` works for any stdio MCP server. On macOS, `--env KEY` (before
  `--`) passes an environment variable through.

## Per session

```sh
for n in 1 2 3 4; do
  claude mcp add remote-chrome-slot$n -- npx -y chrome-devtools-mcp@latest --browserUrl=http://127.0.0.1:$((9221+n))
done
claude mcp add chrome-devtools-local -- npx -y chrome-devtools-mcp@latest   # optional: your own Chrome
```

`--browserUrl` connects to the running slot instead of starting a new
browser. If remote-chrome isn't running, the tools fail.

## Check

```sh
claude mcp list                     # remote-chrome-slot1 … 4: Connected
tools/mcp-share/launchd.sh status   # shared setup on macOS
```

In an open session, run `/mcp` or start a new session to load the servers.
Then ask Claude to open a page in `remote-chrome-slot1` and watch it on
http://localhost:6080.

## Rules for agents

1. `curl -s localhost:9230/claim` reserves a slot. The answer names the MCP
   server to use, e.g. `"mcp":"remote-chrome-slot2"`.
2. Use only that server.
3. `curl -s "localhost:9230/release?slot=2"` when done.

One slot per agent. Agents must not open the web page (6080 or 6081): that
takes the stream away from the person watching.

## Removing

```sh
claude mcp remove remote-chrome-slot1   # and so on
```

The entries are in `~/.claude.json` under
`projects."<directory>".mcpServers`.
