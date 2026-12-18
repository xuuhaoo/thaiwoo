// Optional local transport. Only the browser on this computer can host.
// The game owns membership, routing between skiers and all simulation.
'use strict';
const http = require('node:http');
const { networkInterfaces } = require('node:os');
const { isIPv4 } = require('node:net');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const port = 18080;
const local = '127.0.0.1';
const privateIP = ip => isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip);
const addresses = [...new Set(Object.values(networkInterfaces()).flat()
  .filter(n => !n.internal && privateIP(n.address)).map(n => n.address))];
const hosts = new Set([local, 'localhost', ...addresses].map(ip => ip + ':' + port));
const html = readFileSync(join(__dirname, 'index.html'), 'utf8');
const isHost = req => req.socket.remoteAddress === local &&
  [local + ':' + port, 'localhost:' + port].includes(req.headers.host);
const allowed = req => hosts.has(req.headers.host) &&
  (req.socket.remoteAddress === local || privateIP(req.socket.remoteAddress));

const server = http.createServer((req, res) => {
  if (!allowed(req)) return res.writeHead(403).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const path = req.url.split('?')[0];
  if (path !== '/' && path !== '/index.html') return res.writeHead(404).end();
  const role = isHost(req) ? 'host' : 'guest';
  const ips = role === 'host' ? addresses.join(' ') : '';
  const meta = '<meta name="thaiwoo-lan" content="' + role + '" data-ips="' + ips + '">';
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'none'; connect-src 'self' ws://" + req.headers.host
  });
  res.end(html.replace('<head>', '<head>' + meta));
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
let host;
const waiting = new Map();
server.on('upgrade', (req, socket, head) => {
  if (!allowed(req) || req.headers.origin !== 'http://' + req.headers.host ||
      !(req.url === '/join' || (isHost(req) && (req.url === '/host' || req.url.startsWith('/accept/'))))) {
    return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  }
  sockets.handleUpgrade(req, socket, head, ws => {
    ws.on('error', () => ws.terminate());
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    if (req.url === '/host') {
      if (host) return ws.close(4001);
      host = ws;
      ws.on('close', () => {
        host = null;
        waiting.clear();
        for (const link of sockets.clients) link.close(4004);
      });
      ws.send('ready');
      return;
    }
    if (host?.readyState !== WebSocket.OPEN) return ws.close(4004);
    if (req.url === '/join') {
      if (waiting.size >= 16 || sockets.clients.size > 40) return ws.close(4003);
      // Pair each visitor with a separate host-side socket. Only the local
      // control connection gets the single-use pairing token.
      const ticket = randomUUID();
      waiting.set(ticket, ws);
      const timer = setTimeout(() => {
        if (waiting.delete(ticket)) ws.close(4005);
      }, 10000);
      ws.on('close', () => { clearTimeout(timer); waiting.delete(ticket); });
      host.send(ticket);
      return;
    }
    const ticket = req.url.slice('/accept/'.length);
    const guest = waiting.get(ticket);
    if (!waiting.delete(ticket) || guest.readyState !== WebSocket.OPEN) return ws.close(4004);
    for (const [source, target] of [[ws, guest], [guest, ws]]) {
      source.on('message', (bytes, binary) => {
        if (binary || target.bufferedAmount > 512 * 1024) return source.close(1008);
        if (target.readyState === WebSocket.OPEN) target.send(bytes, { binary: false });
      });
      source.on('close', () => target.close());
    }
  });
});

setInterval(() => {
  for (const ws of sockets.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15000).unref();

server.on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? '18080 端口已被占用，请检查是否已经开服。' : err.message);
  process.exitCode = 1;
});
server.listen(port, '0.0.0.0', () => {
  const url = 'http://' + local + ':' + port + '/';
  console.log('房主请打开 ' + url + ' 并保持网页和本窗口开启。');
  for (const ip of addresses) console.log('朋友在浏览器地址栏打开 http://' + ip + ':' + port + '/');
  if (addresses.length) console.log('请保留开头的 http://，误用 https:// 会出现 SSL 错误。');
  if (!addresses.length) console.log('未找到内网 IPv4 地址，请接入局域网后重新启动。');
  console.log('请仅在可信局域网使用。按 Ctrl+C 停止服务。');
  if (process.argv.includes('--open') && process.platform === 'darwin') {
    require('node:child_process').spawn('open', [url], { stdio: 'ignore' });
  }
});
