// ============================================================================
// BlockCanvas · 多页项目预览用本机静态服务器（v0.4.7 第 23 批）
// ----------------------------------------------------------------------------
// 规则（用户拍板）：
//   · 只服务「已经导出的文件夹」，不生成任何临时预览 HTML；
//   · 必须先导出成功才能预览（由调用方校验 exportDir / lastExportDir）；
//   · 只监听 127.0.0.1（不暴露局域网）；端口从 4173 起，被占用就自动 +1；
//   · 桌面三端同一套 node:http 实现；程序退出自动关；
//   · 正常静态站语义：MIME / HEAD / Range(206) / no-store for HTML / 防目录穿越。
// ============================================================================
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, normalize, sep, extname } from 'node:path';

const HOST = '127.0.0.1';
const START_PORT = 4173;
const MAX_TRIES = 200;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.wasm': 'application/wasm',
  '.txt2': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.zip': 'application/zip'
};

let server: Server | null = null;
let currentRoot = '';
let currentPort = 0;
let starting: Promise<{ ok: boolean; port?: number; error?: string }> | null = null;

function resolveRequestPath(root: string, reqUrl: string): string | null {
  let pathname = reqUrl.split('?')[0].split('#')[0];
  try { pathname = decodeURIComponent(pathname); } catch { return null; }
  // 去掉前导 /，空路径 → index.html；目录路径补 index.html
  let rel = pathname.replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const rootAbs = normalize(root);
  const abs = normalize(join(rootAbs, rel));
  // 防目录穿越：解析后的绝对路径必须在 root 下
  if (abs !== rootAbs && !abs.startsWith(rootAbs.endsWith(sep) ? rootAbs : rootAbs + sep)) return null;
  return abs;
}

function serve(req: IncomingMessage, res: ServerResponse, root: string): void {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }); res.end('Method Not Allowed'); return;
    }
    const abs = resolveRequestPath(root, req.url || '/');
    if (!abs) { res.writeHead(403); res.end('Forbidden'); return; }
    if (!existsSync(abs)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return; }
    let st = statSync(abs);
    let file = abs;
    if (st.isDirectory()) {
      const idx = join(abs, 'index.html');
      if (!existsSync(idx)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return; }
      file = idx; st = statSync(file);
    }
    if (!st.isFile()) { res.writeHead(404); res.end('404 Not Found'); return; }
    const ext = extname(file).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    const total = st.size;
    const headers: Record<string, string> = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': ext === '.html' || ext === '.htm' ? 'no-store' : 'no-cache',
      'Access-Control-Allow-Origin': '*'
    };
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(String(range));
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : total - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end >= total) end = total - 1;
      if (start > end || start >= total) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` }); res.end(); return;
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(end - start + 1) });
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': String(total) });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).pipe(res);
  } catch (e) {
    try { res.writeHead(500); res.end('500 ' + String((e as Error)?.message ?? e)); } catch { /* ignore */ }
  }
}

function tryListen(root: string, port: number, left: number): Promise<{ ok: boolean; port?: number; error?: string }> {
  return new Promise((resolvePromise) => {
    const s = createServer((req, res) => serve(req, res, currentRoot || root));
    const onError = (err: NodeJS.ErrnoException) => {
      s.removeListener('listening', onListening);
      try { s.close(); } catch { /* ignore */ }
      if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES') && left > 0 && port + 1 < 65535) {
        resolvePromise(tryListen(root, port + 1, left - 1));
      } else {
        resolvePromise({ ok: false, error: `端口 ${port} 起无法监听：${err?.message || err}` });
      }
    };
    const onListening = () => {
      s.removeListener('error', onError);
      server = s;
      currentRoot = root;
      currentPort = port;
      resolvePromise({ ok: true, port });
    };
    s.once('error', onError);
    s.once('listening', onListening);
    s.listen(port, HOST);
  });
}

/** 确保本地预览服务器已启动并指向 root（每次预览都调用；复用已启动的服务器） */
export async function ensurePreviewServer(root: string): Promise<{ ok: boolean; port?: number; root?: string; error?: string }> {
  const absRoot = normalize(String(root || ''));
  if (!absRoot || !existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    return { ok: false, error: '导出文件夹不存在，请先导出到文件夹' };
  }
  if (server && server.listening && currentPort) {
    currentRoot = absRoot; // 同一进程内切换导出目录：只换服务根，不重启服务器/换端口
    return { ok: true, port: currentPort, root: absRoot };
  }
  if (starting) return starting;
  starting = tryListen(absRoot, START_PORT, MAX_TRIES).then((r) => {
    starting = null;
    return r.ok ? { ...r, root: absRoot } : r;
  });
  return starting;
}

export function closePreviewServer(): void {
  try { server?.close(); } catch { /* ignore */ }
  server = null; currentPort = 0; currentRoot = '';
}
