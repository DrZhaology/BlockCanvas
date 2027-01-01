// BlockCanvas · 项目库卡片缩略图（v0.4.7 第 23 批收尾）
//
// 用户要求：全部项目库里的卡片不再长得一样，要渲染「网页最上部」作为缩略图。
// 做法：渲染层用项目的场景生成 exportHTML（与导出同一套），交给这里一个隐藏的离屏窗口加载、
// 截取 1280×800 的视口顶部，再压成 480px 宽的 JPEG 缓存到 data/cache/project-thumbs/<key>.jpg。
// key 含工程 mtime：工程一保存，旧缩略图自然失效并重新渲染。
import { BrowserWindow } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataRoot } from './userData';

const THUMB_W = 480;
const VIEW_W = 1280;
const VIEW_H = 800;

function thumbDir(): string {
  const d = join(dataRoot(), 'cache', 'project-thumbs');
  try { if (!existsSync(d)) mkdirSync(d, { recursive: true }); } catch { /* ignore */ }
  return d;
}

function keyOf(filePath: string, mtimeMs: number): string {
  const id = createHash('sha1').update(filePath.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 16);
  return `${id}-${Math.round(mtimeMs)}`;
}

function currentKey(filePath: string): string | null {
  try {
    if (!existsSync(filePath)) return null;
    const st = statSync(filePath);
    return keyOf(filePath, st.mtimeMs);
  } catch { return null; }
}

function thumbFile(filePath: string): string | null {
  const key = currentKey(filePath);
  if (!key) return null;
  const p = join(thumbDir(), `${key}.jpg`);
  return existsSync(p) ? p : null;
}

/** 已缓存的缩略图（当前工程版本）→ data URL；没有返回 null */
export function getProjectThumbDataUrl(filePath: string): string | null {
  try {
    const p = thumbFile(filePath);
    if (!p) return null;
    const buf = readFileSync(p);
    if (buf.length === 0) return null;
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch { return null; }
}

function pruneOld(filePath: string): void {
  try {
    const id = createHash('sha1').update(filePath.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 16);
    const cur = currentKey(filePath) || '';
    const dir = thumbDir();
    for (const f of readdirSync(dir)) {
      if (f.startsWith(`${id}-`) && !f.startsWith(`${cur}.jpg`)) {
        try { unlinkSync(join(dir, f)); } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }
}

let renderChain: Promise<unknown> = Promise.resolve();

/**
 * 用一段 HTML 渲染缩略图并缓存；返回 data URL。串行执行（同一时间只开一个离屏窗口）。
 * html 由渲染层的 exportHTML 生成（不写任何临时预览文件）。
 */
export function renderProjectThumb(filePath: string, html: string): Promise<string | null> {
  const job = renderChain.then(() => doRender(filePath, html)).catch(() => null);
  renderChain = job;
  return job as Promise<string | null>;
}

async function doRender(filePath: string, html: string): Promise<string | null> {
  if (!filePath || !html || !existsSync(filePath)) return null;
  const cached = thumbFile(filePath);
  if (cached) return getProjectThumbDataUrl(filePath);
  let win: BrowserWindow | null = null;
  try {
    win = new BrowserWindow({
      show: false,
      width: VIEW_W,
      height: VIEW_H,
      backgroundColor: '#ffffff',
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false
      }
    });
    try { win.setPosition(-32000, -32000); } catch { /* ignore */ }
    win.setContentSize(VIEW_W, VIEW_H);
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    let loaded = false;
    try {
      await win.loadURL(dataUrl);
      loaded = true;
    } catch { /* 超大页面 data: URL 可能超限 → 退回临时文件加载后立即删除 */ }
    if (!loaded) {
      const tmp = join(thumbDir(), `.render-${Date.now().toString(36)}.html`);
      try {
        writeFileSync(tmp, html, 'utf-8');
        await win.loadURL(`file:///${tmp.replace(/\\/g, '/')}`);
      } finally {
        try { unlinkSync(tmp); } catch { /* ignore */ }
      }
    }
    // 给页面脚本/图片一点落地时间（最多 ~1 秒），缩略图只要求顶部观感
    await new Promise((r) => setTimeout(r, 700));
    try { win.webContents.setBackgroundThrottling(false); } catch { /* ignore */ }
    const img = await win.webContents.capturePage();
    if (!img || img.isEmpty()) return null;
    const size = img.getSize();
    if (!size.width || !size.height) return null;
    const resized = img.resize({ width: THUMB_W, height: Math.max(1, Math.round((size.height * THUMB_W) / size.width)), quality: 'good' });
    const buf = resized.toJPEG(82);
    if (!buf || buf.length === 0) return null;
    const key = currentKey(filePath);
    if (!key) return null;
    mkdirSync(thumbDir(), { recursive: true });
    writeFileSync(join(thumbDir(), `${key}.jpg`), buf);
    pruneOld(filePath);
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  } finally {
    try { win?.destroy(); } catch { /* ignore */ }
  }
}

/** 删除某个工程的缩略图缓存（删除工程时调用） */
export function deleteProjectThumbs(filePath: string): void {
  try {
    const id = createHash('sha1').update(filePath.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 16);
    const dir = thumbDir();
    for (const f of readdirSync(dir)) {
      if (f.startsWith(`${id}-`)) { try { unlinkSync(join(dir, f)); } catch { /* ignore */ } }
    }
  } catch { /* ignore */ }
}
