#!/usr/bin/env bash
# Run one mcp-share service per stdio MCP server as a macOS LaunchAgent.
#
#   launchd.sh install <name> <port> -- <command> [args...]   # write plist, (re)start
#   launchd.sh uninstall <name>                               # stop, remove plist
#   launchd.sh status                                         # all mcp-share services + health
#
# Env vars named with --env KEY (repeatable, before --) are copied from the current
# environment into the plist, e.g. launchd.sh install jira 9256 --env JIRA_HOST -- node ...
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
LOGDIR="$HOME/Library/Logs/mcp-share"
PREFIX="dev.mcp-share"

die() { echo "launchd.sh: $*" >&2; exit 1; }
xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

cmd_install() {
  local name="${1:-}" port="${2:-}"; shift 2 || die "usage: install <name> <port> [--env KEY]... -- <command> [args...]"
  [[ "$name" =~ ^[a-z0-9-]+$ ]] || die "name must be lower-case letters, digits, hyphens"
  [[ "$port" =~ ^[0-9]+$ ]] || die "port must be a number"
  local envkeys=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do
    [[ "$1" == "--env" && -n "${2:-}" ]] || die "unexpected argument $1"
    envkeys+=("$2"); shift 2
  done
  [[ "${1:-}" == "--" && $# -ge 2 ]] || die "missing -- <command> [args...]"
  shift

  [[ -d "$HERE/node_modules/@modelcontextprotocol/sdk" ]] || (cd "$HERE" && npm install --silent)
  local node; node="$(command -v node)" || die "node not on PATH"
  local label="$PREFIX.$name" plist="$AGENTS/$PREFIX.$name.plist"
  mkdir -p "$AGENTS" "$LOGDIR"

  {
    cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
EOF
    for a in "$node" "$HERE/mcp-share.mjs" --port "$port" --name "$name" -- "$@"; do
      printf '    <string>%s</string>\n' "$(printf '%s' "$a" | xml)"
    done
    cat <<EOF
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(printf '%s' "$PATH" | xml)</string>
    <key>HOME</key><string>$(printf '%s' "$HOME" | xml)</string>
EOF
    for k in ${envkeys[@]+"${envkeys[@]}"}; do
      [[ -n "${!k:-}" ]] || die "env $k is not set"
      printf '    <key>%s</key><string>%s</string>\n' "$k" "$(printf '%s' "${!k}" | xml)"
    done
    cat <<EOF
  </dict>
  <key>WorkingDirectory</key><string>$(printf '%s' "$HOME" | xml)</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOGDIR/$name.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/$name.log</string>
</dict>
</plist>
EOF
  } > "$plist.tmp"
  chmod 600 "$plist.tmp"
  plutil -lint "$plist.tmp" >/dev/null || die "generated plist is invalid"
  mv "$plist.tmp" "$plist"

  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  echo "installed $label -> http://127.0.0.1:$port/mcp (log $LOGDIR/$name.log)"
}

cmd_uninstall() {
  local name="${1:-}"; [[ -n "$name" ]] || die "usage: uninstall <name>"
  launchctl bootout "gui/$(id -u)/$PREFIX.$name" 2>/dev/null || true
  rm -f "$AGENTS/$PREFIX.$name.plist"
  echo "removed $PREFIX.$name"
}

cmd_status() {
  shopt -s nullglob
  for plist in "$AGENTS/$PREFIX".*.plist; do
    local name="${plist##*/$PREFIX.}"; name="${name%.plist}"
    local port; port="$(/usr/libexec/PlistBuddy -c 'Print :ProgramArguments' "$plist" | awk '/--port/{getline; print $1; exit}')"
    local health; health="$(curl -s --max-time 3 "http://127.0.0.1:$port/healthz" || echo 'DOWN')"
    printf '%-24s :%-5s %s\n' "$name" "$port" "$health"
  done
}

case "${1:-}" in
  install) shift; cmd_install "$@" ;;
  uninstall) shift; cmd_uninstall "$@" ;;
  status) cmd_status ;;
  *) die "usage: launchd.sh install|uninstall|status" ;;
esac
