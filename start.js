#!/usr/bin/env node
/**
 * start.js
 * ────────────────────────────────────────────────────────────────
 * Node.js version of start.py — run this with Node instead of
 * Python, and it does the same job:
 *
 *   1. Launches ai_generative.py (the Python AI backend) on :5001
 *   2. Serves the app (index-1.html) on :8000
 *   3. Opens it in your default browser
 *
 * Usage:
 *     pip install flask flask-cors requests beautifulsoup4
 *     node start.js
 *
 * Press Ctrl+C to stop both.
 *
 * Why this has to be Node and not a browser script: a page's own
 * JavaScript (React included) runs inside the browser's sandbox and
 * can NEVER launch a local program — every browser blocks that, for
 * security, no matter how the frontend code is organized into files.
 * Node.js runs directly on your machine instead of inside a browser,
 * which is what lets IT spawn Python. This file has no npm
 * dependencies — only Node's own built-in modules — so there's
 * nothing to install beyond Node itself.
 * ────────────────────────────────────────────────────────────────
 */

const { spawn, exec } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const FRONTEND_PORT = 8000;
const BACKEND_SCRIPT = 'ai_generative.py';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function pickIndexFile() {
  for (const name of ['index-1.html', 'index.html']) {
    if (fs.existsSync(path.join(HERE, name))) return name;
  }
  console.error('❌ No index HTML file found next to start.js — aborting.');
  process.exit(1);
}

function findPython() {
  // Try common command names; spawn's own error handler below reports
  // clearly if none of them are actually on PATH.
  return process.platform === 'win32' ? 'python' : 'python3';
}

function startBackend() {
  const backendPath = path.join(HERE, BACKEND_SCRIPT);
  if (!fs.existsSync(backendPath)) {
    console.error(`❌ Could not find ${BACKEND_SCRIPT} next to start.js — aborting.`);
    process.exit(1);
  }

  const py = findPython();
  console.log(`🧠 Starting AI backend (${BACKEND_SCRIPT}) on :5001 ...`);
  const proc = spawn(py, [backendPath], { stdio: 'inherit' });

  proc.on('error', () => {
    console.error(`❌ Could not run "${py}" — is Python installed and on your PATH?`);
    console.error('   (On some systems the command is "python" instead of "python3", or vice versa.)');
  });

  return proc;
}

function serveFrontend() {
  const server = http.createServer((req, res) => {
    const urlPath = req.url === '/' ? '/' + pickIndexFile() : req.url;
    const filePath = path.join(HERE, decodeURIComponent(urlPath.split('?')[0]));

    // Basic path-traversal guard — never serve a file outside this folder.
    if (!filePath.startsWith(HERE)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });

  server.listen(FRONTEND_PORT, () => {
    console.log(`🌐 Serving the app on :${FRONTEND_PORT} ...`);
  });

  return server;
}

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin' ? `open "${url}"` :
    process.platform === 'win32' ? `start "" "${url}"` :
    `xdg-open "${url}"`;
  exec(cmd, () => {}); // best-effort — if it fails, the URL is printed anyway
}

function main() {
  const backend = startBackend();
  serveFrontend();

  setTimeout(() => {
    const url = `http://localhost:${FRONTEND_PORT}/${pickIndexFile()}`;
    console.log(`🚀 Opening ${url}`);
    openBrowser(url);
    console.log('\nBoth servers are running. Press Ctrl+C to stop.\n');
  }, 1200); // give the backend a moment to come up first

  process.on('SIGINT', () => {
    console.log('\nShutting down...');
    backend.kill();
    process.exit(0);
  });
}

main();
