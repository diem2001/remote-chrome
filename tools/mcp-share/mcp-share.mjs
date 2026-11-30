#!/usr/bin/env node
// Serve ONE stdio MCP server to any number of MCP clients over Streamable HTTP.
//
// Every Claude Code session normally spawns its own copy of each stdio MCP server,
// so 20 sessions x 5 chrome-devtools-mcp servers = 100 node processes. mcp-share
// starts the server once and multiplexes: each HTTP client gets its own MCP session,
// and all of them forward requests to the one shared child.
//
// Usage: mcp-share.mjs --port 9251 [--host 127.0.0.1] [--name slot1] -- <command> [args...]
// Register in Claude Code: {"type": "http", "url": "http://127.0.0.1:9251/mcp"}

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest, ResultSchema } from '@modelcontextprotocol/sdk/types.js';

function parseArgs(argv) {
  const sep = argv.indexOf('--');
  if (sep < 0 || sep === argv.length - 1) usage('missing "-- <command> [args...]"');
  const opts = { host: '127.0.0.1', port: 0, name: 'mcp-share' };
  const own = argv.slice(0, sep);
  for (let i = 0; i < own.length; i++) {
    const [key, inline] = own[i].split('=', 2);
    const value = inline ?? own[++i];
    if (key === '--port') opts.port = Number(value);
    else if (key === '--host') opts.host = value;
    else if (key === '--name') opts.name = value;
    else usage(`unknown option ${own[i]}`);
  }
  if (!Number.isInteger(opts.port) || opts.port <= 0) usage('--port is required');
  return { ...opts, command: argv[sep + 1], args: argv.slice(sep + 2) };
}

function usage(msg) {
  console.error(`mcp-share: ${msg}\nusage: mcp-share.mjs --port N [--host H] [--name N] -- <command> [args...]`);
  process.exit(2);
}

const log = (...a) => console.error(new Date().toISOString(), ...a);
const opts = parseArgs(process.argv.slice(2));
// A tool call can legitimately run for minutes (traces, slow pages); progress resets it.
const CALL_TIMEOUT_MS = 15 * 60 * 1000;

const child = new Client({ name: `mcp-share:${opts.name}`, version: '1.0.0' }, { capabilities: {} });
const sessions = new Map(); // mcp-session-id -> { transport, server, lastSeen }
// Clients that exit without DELETE leave a session behind; drop those after a long idle time.
const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
setInterval(() => {
  const cutoff = Date.now() - SESSION_IDLE_MS;
  for (const [id, entry] of sessions) {
    if (entry.lastSeen < cutoff) { sessions.delete(id); entry.transport.close().catch(() => {}); log(`session expired ${id}`); }
  }
}, 60 * 60 * 1000).unref();

child.fallbackNotificationHandler = async (notification) => {
  // list_changed and similar notifications concern every client.
  for (const { server } of sessions.values()) server.notification(notification).catch(() => {});
};
child.onclose = () => {
  // launchd restarts us; clients re-initialize on the 404 for their old session id.
  log('child MCP server exited, shutting down');
  process.exit(1);
};

await child.connect(new StdioClientTransport({
  command: opts.command,
  args: opts.args,
  env: process.env,
  stderr: 'inherit',
}));
const childInfo = child.getServerVersion() ?? { name: opts.name, version: '0.0.0' };
const childCaps = child.getServerCapabilities() ?? {};
const childInstructions = child.getInstructions();
log(`child ready: ${childInfo.name} ${childInfo.version}`);

function newServer() {
  const server = new Server(
    { name: childInfo.name, version: childInfo.version },
    { capabilities: childCaps, ...(childInstructions ? { instructions: childInstructions } : {}) },
  );
  // Everything except initialize/ping goes to the shared child; the SDK maps request ids per side.
  server.fallbackRequestHandler = async (request, extra) => {
    const { method, params } = request;
    return child.request({ method, params }, ResultSchema, {
      signal: extra.signal,
      timeout: CALL_TIMEOUT_MS,
      resetTimeoutOnProgress: true,
    });
  };
  return server;
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

function reply(res, status, message) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
}

const httpServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: opts.name, child: childInfo, sessions: sessions.size }));
      return;
    }
    if (url.pathname !== '/mcp') return reply(res, 404, 'not found');

    const sid = req.headers['mcp-session-id'];
    const body = req.method === 'POST' ? await readJson(req) : undefined;
    let entry = sid ? sessions.get(sid) : undefined;

    if (!entry) {
      const initializing = req.method === 'POST' && !sid
        && (Array.isArray(body) ? body.some(isInitializeRequest) : isInitializeRequest(body));
      // 404 on an unknown session tells the client to start a new one (spec, Streamable HTTP).
      if (!initializing) return reply(res, sid ? 404 : 400, sid ? 'session not found' : 'no session; send initialize first');
      const server = newServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => { sessions.set(id, { transport, server, lastSeen: Date.now() }); log(`session open ${id} (${sessions.size})`); },
      });
      transport.onclose = () => {
        if (transport.sessionId && sessions.delete(transport.sessionId)) log(`session closed ${transport.sessionId} (${sessions.size})`);
      };
      await server.connect(transport);
      entry = { transport, server };
    }
    entry.lastSeen = Date.now();
    await entry.transport.handleRequest(req, res, body);
  } catch (err) {
    log('request failed:', err?.message ?? err);
    if (!res.headersSent) reply(res, 500, 'internal error');
  }
});

httpServer.listen(opts.port, opts.host, () => log(`${opts.name} listening on http://${opts.host}:${opts.port}/mcp`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    httpServer.close();
    await child.close().catch(() => {});
    process.exit(0);
  });
}
