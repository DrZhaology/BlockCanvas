// ============================================================================
// BlockCanvas · HTML 逆向导入的主进程通道（v0.4.7 第 6 轮）
// ----------------------------------------------------------------------------
// 只做三件主进程才能做的事：
//   1. html:pick          — 选单个 .html 文件并读成文本（嗅探 <meta charset>，支持 UTF-8/GBK…）
//   2. html:fetch-resource — 读取外部 CSS/JS/图片/字体（file:// 直接读，http(s) 用 Electron net.fetch，
//                           不受渲染层 CORS 限制）
//   3. assets:save-b64    — 把 base64 / 外链资源存进素材缓存（内容哈希命名，天然去重）
// DOM 解析、CSS url()/@import 改写、场景树映射都在渲染层 lib/htmlImport.ts 里做。
// ============================================================================
import { ipcMain, net } from 'electron';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { showOpenDialog } from './context';
import { saveAssetBuffer } from '../assets';

const MAX_TEXT = 24 * 1024 * 1024;
const MAX_BINARY = 96 * 1024 * 1024;

/** 从 HTML 头部字节猜字符集（<meta charset> 或 http-equiv=Content-Type） */
function sniffCharset(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return 'utf-8';
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return 'utf-16le';
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) return 'utf-16be';
  const head = buf.subarray(0, 4096).toString('latin1');
  const m1 = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  if (m1) return m1[1].toLowerCase();
  const m2 = /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9_-]+)/i.exec(head);
  if (m2) return m2[1].toLowerCase();
  return 'utf-8';
}

function decodeBuffer(buf: Buffer, charsetHint?: string): string {
  const label = (charsetHint || sniffCharset(buf) || 'utf-8').trim().toLowerCase();
  try {
    return new TextDecoder(label, { fatal: false }).decode(buf);
  } catch {
    return buf.toString('utf-8');
  }
}

function extFromMime(mime: string): string {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif',
    'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
    'image/vnd.microsoft.icon': 'ico', 'image/avif': 'avif',
    'font/woff': 'woff', 'font/woff2': 'woff2', 'font/ttf': 'ttf', 'font/otf': 'otf',
    'application/font-woff': 'woff', 'application/font-woff2': 'woff2',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv',
    'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
    'text/css': 'css', 'text/javascript': 'js', 'application/javascript': 'js',
    'application/json': 'json', 'text/html': 'html', 'text/plain': 'txt'
  };
  return map[m] || '';
}

export function registerHtmlImportIpc(): void {
  /**
   * 选一个 HTML 文件（单文件）。传了 filePath 就直接读（探针 / 双击文件关联用）。
   * 返回 html 文本、文件名、baseUrl（file:// URL），供渲染层解析相对路径。
   */
  ipcMain.handle('html:pick', async (_evt, filePath?: string) => {
    try {
      let target = String(filePath || '').trim();
      if (!target) {
        const res = await showOpenDialog({
          title: '选择要导入的 HTML 文件（单个）',
          properties: ['openFile'],
          filters: [{ name: 'HTML 网页', extensions: ['html', 'htm', 'xhtml'] }]
        });
        if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
        target = res.filePaths[0];
      }
      if (!existsSync(target)) return { ok: false, error: '找不到这个文件' };
      const st = statSync(target);
      if (!st.isFile()) return { ok: false, error: '请选择一个 HTML 文件' };
      if (st.size > MAX_TEXT) return { ok: false, error: 'HTML 文件太大（超过 24MB），无法导入' };
      const buf = readFileSync(target);
      const html = decodeBuffer(buf);
      return {
        ok: true,
        path: target,
        name: basename(target),
        html,
        baseUrl: pathToFileURL(target).href,
        charset: sniffCharset(buf)
      };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  });

  /**
   * 读取一个外部资源。url 必须是绝对 URL（renderer 已按 baseUrl new URL 过）。
   * as='text' 返回 { text }；as='binary' 返回 { base64 }。带超时与大小上限。
   */
  ipcMain.handle('html:fetch-resource', async (_evt, rawUrl: string, as: 'text' | 'binary' = 'binary', charsetHint?: string) => {
    try {
      const url = new URL(String(rawUrl || ''));
      let buf: Buffer;
      let contentType = '';
      let finalUrl = url.href;
      let contentCharset = charsetHint || '';
      if (url.protocol === 'file:') {
        const p = fileURLToPath(url);
        if (!existsSync(p)) return { ok: false, error: '文件不存在：' + p };
        const st = statSync(p);
        if (!st.isFile()) return { ok: false, error: '不是文件：' + p };
        if (st.size > (as === 'text' ? MAX_TEXT : MAX_BINARY)) return { ok: false, error: '资源太大' };
        buf = readFileSync(p);
        const ext = extname(p).slice(1).toLowerCase();
        contentType = ext === 'css' ? 'text/css' : ext === 'js' || ext === 'mjs' ? 'application/javascript'
          : ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
            : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : ext === 'woff2' ? 'font/woff2'
              : ext === 'woff' ? 'font/woff' : ext === 'ttf' ? 'font/ttf' : '';
      } else if (url.protocol === 'http:' || url.protocol === 'https:') {
        const res = await net.fetch(url.href, {
          method: 'GET',
          redirect: 'follow',
          headers: { 'User-Agent': 'Mozilla/5.0 BlockCanvas HTML Import', 'Accept': '*/*' },
          signal: AbortSignal.timeout(25000)
        });
        finalUrl = res.url || url.href;
        contentType = res.headers.get('content-type') || '';
        if (!res.ok) return { ok: false, error: `HTTP ${res.status} ${res.statusText || ''}`.trim(), status: res.status, finalUrl };
        const ab = await res.arrayBuffer();
        if (ab.byteLength > (as === 'text' ? MAX_TEXT : MAX_BINARY)) return { ok: false, error: '资源太大' };
        buf = Buffer.from(ab);
        const cm = /charset\s*=\s*([^;\s]+)/i.exec(contentType);
        if (cm) contentCharset = cm[1].replace(/["']/g, '');
      } else {
        return { ok: false, error: '不支持的地址协议：' + url.protocol };
      }
      const mime = (contentType || '').split(';')[0].trim().toLowerCase();
      if (as === 'text') {
        return { ok: true, text: decodeBuffer(buf, contentCharset), mime, contentType, finalUrl };
      }
      return { ok: true, base64: buf.toString('base64'), mime, contentType, finalUrl, bytes: buf.length };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  });

  /**
   * 把一段 base64 存进素材缓存。ext 可由 renderer 给；没给就按 mime 推。
   * 返回 CachedAsset（name/url/bytes/kind…），最终素材栏列表由 listAssets 读出。
   */
  ipcMain.handle('assets:save-b64', async (_evt, payload: { base64: string; mime?: string; ext?: string; name?: string }) => {
    try {
      const raw = String(payload?.base64 || '');
      if (!raw) return { ok: false, error: '空数据' };
      const data = Buffer.from(raw, 'base64');
      if (data.length === 0) return { ok: false, error: '空数据' };
      if (data.length > MAX_BINARY) return { ok: false, error: '资源太大（超过 96MB）' };
      let ext = String(payload?.ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!ext) ext = extFromMime(String(payload?.mime || '')) || 'bin';
      // svg+xml 之类带加号的后缀在上面的清洗里会丢，单独修一下
      if (ext === 'svgxml') ext = 'svg';
      if (ext === 'html' || ext === 'htm') ext = 'html';
      const item = saveAssetBuffer(data, ext, String(payload?.name || ''));
      if (!item) return { ok: false, error: '素材保存失败' };
      return { ok: true, item };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  });
}
