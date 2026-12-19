// Serves the week-1 test pages on two ports so the iframe page is cross-origin:
//   http://localhost:5174  (parent)   http://127.0.0.1:5175  (child)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'pages');
const types = { '.html': 'text/html', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.css': 'text/css' };

const handler = async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(root, path.endsWith('/') ? `${path}index.html` : path);
  try {
    const body = await readFile(file);
    // Slow images a little so lazy-loading is real.
    if (file.endsWith('.svg')) await new Promise((r) => setTimeout(r, 150));
    // ?nocamera: a site that forbids cameras in frames (Permissions-Policy), for the recording bubble.
    const policy = req.url.includes('nocamera') ? { 'permissions-policy': 'camera=()' } : {};
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', ...policy });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
};

createServer(handler).listen(5174, 'localhost', () => console.log('parent  http://localhost:5174'));
createServer(handler).listen(5175, '127.0.0.1', () => console.log('child   http://127.0.0.1:5175'));
