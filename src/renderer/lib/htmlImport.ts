// ============================================================================
// BlockCanvas · HTML 逆向导入管线（v0.4.7 第 6 轮，C 模式 / 保留 CSS）
// ----------------------------------------------------------------------------
// 用户口径：只选单个 HTML 文件，导入成一个新项目；HTML 是否内联 / 行内样式 / 外部 CSS 或 JS 都要支持，
//   外部 CSS/JS 由程序自己读取；base64、SVG、3D（Canvas/WebGL）也要保留；导入的图片进素材栏，
//   base64 图片在素材栏用特殊样式标识「嵌入 HTML」。
//
// 做法（C 模式）：
//   · 原样式表**原样保留**：<style> 原文 + 外链 CSS 下载后内联，接在导出 <head> 的自动样式后面；
//     元素保留原 class/id，不逐元素拍平 computed 样式 —— 浏览器按原 CSS 重新计算，保真最高。
//   · CSS 里的 @import / url(...)（图片、字体、音视频）递归读取并改写成 bc-img://asset/<hash>；
//     HTML 里的 img/src、srcset、poster、SVG <image href>、行内 style 的 url() 同理。
//   · 外部 <script src> 下载后内联（顺序不变）；内联脚本、SVG、Canvas、自定义元素、复杂标签
//     整块保留为原始 HTML 块（type 'html'），不在解析时改写它们。
//   · 可编辑元素：常见块级/行内标签 + 安全属性 → SceneElement（保留 class/id/style 原文）；
//     带场景模型表达不了的属性（data-* / aria-* / target / name…）或混合内容 → 原始块，避免失真。
//   · 所有提取出的字节都进素材缓存（assets:save-b64），并记进 scene.embeddedAssets（带 fromHtml /
//     fromDataUri 标记），素材栏据此显示、且不会因画布上没有引用就自动消失。
// ============================================================================
import type { SceneElement, SceneGraph, ElementType, ImportedDoc } from '@lib/types';
import { normalizeImportBaseUrl, siteRootOf, resolveImportRef } from '@shared/htmlImportUrl';
import { parseInlineStyleToScene } from '@shared/inlineStyle';
import { collectImportedStyleRules, computeImportedBaseline } from './importedStyle';

export interface ImportedAssetRecord {
  name: string;
  url: string;
  label: string;
  bytes?: number;
  fromDataUri: boolean;
  sourceUrl?: string;
  /** v0.4.7 第 23 批（方案 R）：零复制引用 —— 源文件路径 / 所在原文件 / 源类型 / 内容 hash */
  originalPath?: string;
  inlineSourcePath?: string;
  sourceKind?: 'file' | 'html-inline' | 'url' | 'global' | 'embedded';
  hash?: string;
  mime?: string;
  fromHtml?: boolean;
}

export interface HtmlImportProgress {
  phase: string;
  detail?: string;
  percent?: number;
}

export interface HtmlImportReport {
  sourceName: string;
  title: string;
  elementCount: number;
  rawBlockCount: number;
  styleCount: number;
  scriptCount: number;
  assetCount: number;
  base64AssetCount: number;
  failed: string[];
  rawTags: Record<string, number>;
  ms: number;
}

export interface HtmlImportResult {
  scene: SceneGraph;
  assets: ImportedAssetRecord[];
  report: HtmlImportReport;
}

export interface HtmlImportSource {
  html: string;
  path?: string;
  name?: string;
  baseUrl?: string;
}

type FetchText = (url: string) => Promise<{ ok: boolean; text?: string; finalUrl?: string; error?: string }>;
type FetchBinary = (url: string) => Promise<{ ok: boolean; base64?: string; mime?: string; finalUrl?: string; error?: string }>;

function uuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico', 'image/avif': 'avif',
  'font/woff': 'woff', 'font/woff2': 'woff2', 'font/ttf': 'ttf', 'font/otf': 'otf',
  'application/font-woff': 'woff', 'application/font-woff2': 'woff2',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
  'application/json': 'json', 'text/plain': 'txt'
};

function extOfMime(mime: string): string {
  return MIME_EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || '';
}
const EXT_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  json: 'application/json', txt: 'text/plain', css: 'text/css',
  js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', glb: 'model/gltf-binary',
  gltf: 'model/gltf+json'
};
function mimeOfExtUrl(url: string): string {
  return EXT_MIME[extOfUrl(url)] || 'application/octet-stream';
}
function extOfUrl(url: string): string {
  try {
    const p = new URL(url).pathname;
    const m = /\.([a-z0-9]{2,5})$/i.exec(p);
    return m ? m[1].toLowerCase() : '';
  } catch { return ''; }
}
function baseNameOf(url: string, fallback: string): string {
  try {
    const p = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
    return p || fallback;
  } catch { return fallback; }
}
function escapeHtmlText(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
/** 内联进 <script> 的 JS 文本里若出现 </script 会提前闭合标签 —— 转义成 <\/script（对 JS 语义等价） */
function safeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

/** 文本 → data: URL（base64），用于把 module 依赖图内联成不依赖原目录/跨域的文件 */
function toJsDataUrl(code: string): string {
  try {
    const bytes = new TextEncoder().encode(code);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return 'data:text/javascript;base64,' + btoa(bin);
  } catch {
    return 'data:text/javascript;base64,';
  }
}

/** file:// URL → 本地绝对路径（Windows 盘符去掉前导斜杠；UNC 保留主机） */
function fileUrlToLocalPath(u: string): string {
  try {
    const url = new URL(u);
    if (url.protocol !== 'file:') return '';
    let p = decodeURIComponent(url.pathname);
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    if (url.host && url.host !== 'localhost') return `//${url.host}${p}`;
    return p;
  } catch { return ''; }
}

/** base64 内容 → sha1（Web Crypto，退回主进程 IPC；都没有返回空串 → 走旧的缓存保存兜底） */
async function sha1HexBase64(base64: string): Promise<string> {
  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const d = await crypto.subtle.digest('SHA-1', bytes);
      return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* 退回 IPC */ }
  try {
    const r = await (window.bc as unknown as { hashAssetBase64?: (b: string) => Promise<{ hash?: string }> })?.hashAssetBase64?.(base64);
    return r?.hash || '';
  } catch { return ''; }
}

/** 要内联的模块说明符：相对路径 / 绝对 URL / 站内根路径；裸包名（three）交给 importmap） */
function moduleSpecNeedsInline(spec: string): boolean {
  if (!spec || /^(data:|node:|bc-img:|about:|javascript:)/i.test(spec)) return false;
  return spec.startsWith('.') || spec.startsWith('/') || /^(https?:|file:)/i.test(spec);
}

/** data: URI → { mime, base64 }；非 base64 的 data（如 data:image/svg+xml;utf8,…）先按文本编码 */
function parseDataUri(uri: string): { mime: string; base64: string } | null {
  const m = /^data:([^,]*?),(.*)$/is.exec(uri.trim());
  if (!m) return null;
  const meta = m[1] || '';
  const isB64 = /;base64/i.test(meta);
  const mime = (meta.split(';')[0] || 'application/octet-stream').trim().toLowerCase();
  let base64 = '';
  if (isB64) {
    base64 = m[2].replace(/\s+/g, '');
  } else {
    try {
      const text = decodeURIComponent(m[2]);
      const bytes = new TextEncoder().encode(text);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      base64 = btoa(bin);
    } catch { return null; }
  }
  return { mime, base64 };
}

/** 从 <meta> 之外的地方不回退；真正解析交给 DOMParser（浏览器会处理实体、隐式闭合等） */
export async function importHtmlToScene(
  src: HtmlImportSource,
  opts?: { onProgress?: (p: HtmlImportProgress) => void }
): Promise<HtmlImportResult> {
  const t0 = Date.now();
  const report0 = { failed: [] as string[] };
  const onProgress = opts?.onProgress || (() => {});
  onProgress({ phase: '解析 HTML…', percent: 4 });

  const parser = new DOMParser();
  const doc = parser.parseFromString(src.html || '', 'text/html');
  if (!doc || !doc.documentElement) throw new Error('不是有效的 HTML 文档');
  const name = src.name || (src.path ? src.path.split(/[\\/]/).pop() || '导入页面' : '导入页面');
  // v0.4.7 第 7 轮：本地导入的站点根 = HTML 所在目录（siteRoot）。pathToFileURL() 已编码，绝不能再 encodeURI。
  const baseUrl = normalizeImportBaseUrl(src);
  const siteRoot = siteRootOf(baseUrl);

  // 原文档的 <base href>：按站点根口径解析（<base href="/"> 就是 HTML 所在目录），并回写成绝对地址，
  // 否则导出页 / srcdoc 里它还按 "/" 解析到宿主的根（磁盘根 / 页面源站根）。
  let base = baseUrl;
  const baseEl = doc.querySelector('base[href]');
  if (baseEl) {
    const rawBaseHref = (baseEl.getAttribute('href') || '').trim();
    if (rawBaseHref) {
      base = resolveImportRef(rawBaseHref, baseUrl, siteRoot) || baseUrl;
      baseEl.setAttribute('href', base);
    }
  }
  const resolve = (ref: string): string => resolveImportRef(ref, base, siteRoot);

  // ---------- 素材注册 / 读取 ----------
  const assetMap = new Map<string, ImportedAssetRecord>();
  const assetBySource = new Map<string, string>(); // sourceUrl/dataKey → bc-img url（避免重复读同一资源）
  let assetSeq = 0;

  const registerAsset = async (p: {
    base64?: string; url?: string; mime?: string; ext?: string; name?: string; fromDataUri: boolean; sourceUrl?: string; dataSource?: string;
  }): Promise<string> => {
    const key = p.fromDataUri
      ? 'data:' + (p.base64 || '').slice(0, 64) + ':' + (p.base64 || '').length
      : (p.sourceUrl || '');
    if (key && assetBySource.has(key)) return assetBySource.get(key)!;
    assetSeq += 1;
    const label = p.name || `内嵌资源 ${assetSeq}`;
    let base64 = p.base64 || '';
    let mime = p.mime || '';
    let ext = p.ext || '';
    let finalUrl = p.sourceUrl || '';
    if (!base64 && p.sourceUrl) {
      try {
        const r = await fetchBinary(p.sourceUrl);
        if (r.ok && r.base64) {
          base64 = r.base64; mime = r.mime || mime; ext = ext || extOfMime(mime) || extOfUrl(r.finalUrl || p.sourceUrl);
          finalUrl = r.finalUrl || p.sourceUrl;
        } else {
          report0.failed.push(`资源读取失败：${baseNameOf(p.sourceUrl, p.sourceUrl)} ${r.error || ''}`.trim());
          return '';
        }
      } catch (e) {
        report0.failed.push(`资源读取失败：${baseNameOf(p.sourceUrl, p.sourceUrl)} ${String((e as Error)?.message ?? e)}`);
        return '';
      }
    }
    if (!base64) return '';
    ext = ext || extOfMime(mime) || 'bin';
    ext = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
    // v0.4.7 第 23 批（方案 R）：默认「零复制引用」——不写全局缓存、不复制进项目，
    // 只按内容 sha1 起名并记录「源在哪」；协议层按需直接读源文件 / 从原文件提取 data URI / 下载 URL。
    const hash = await sha1HexBase64(base64);
    const name = hash ? `${hash}.${ext}` : '';
    const filePath = p.sourceUrl ? fileUrlToLocalPath(finalUrl || p.sourceUrl) : '';
    const isHttp = /^https?:/i.test(finalUrl || p.sourceUrl || '');
    const inlinePath = p.fromDataUri ? fileUrlToLocalPath(p.dataSource || '') : '';
    let rec: ImportedAssetRecord | null = null;
    if (name) {
      const existing = assetMap.get(name);
      if (existing) {
        // 同一份内容既被普通外链引用、又被 data: URI 内嵌引用 → 合并来源标记（仍是同一份素材）
        if (p.fromDataUri) existing.fromDataUri = true;
        if (key) assetBySource.set(key, existing.url);
        return existing.url;
      }
      const bytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
      if (p.fromDataUri && inlinePath) {
        rec = { name, url: `bc-img://asset/${name}`, label, bytes, fromDataUri: true, fromHtml: true,
          sourceKind: 'html-inline', inlineSourcePath: inlinePath, hash, mime };
      } else if (filePath) {
        rec = { name, url: `bc-img://asset/${name}`, label, bytes, fromDataUri: p.fromDataUri, fromHtml: true,
          sourceKind: 'file', originalPath: filePath, sourceUrl: p.sourceUrl, hash, mime };
      } else if (isHttp) {
        rec = { name, url: `bc-img://asset/${name}`, label, bytes, fromDataUri: false, fromHtml: true,
          sourceKind: 'url', sourceUrl: finalUrl || p.sourceUrl, hash, mime };
      }
    }
    if (!rec) {
      // 兜底：没有源路径（如直接喂 HTML 字符串 / 无主进程的测试环境）→ 沿用旧的缓存保存
      const res = await window.bc.saveAssetBase64({ base64, mime, ext, name: label });
      if (!res.ok || !res.item) {
        report0.failed.push(`素材保存失败：${label} ${res.error || ''}`.trim());
        return '';
      }
      const item = res.item;
      const url = `bc-img://asset/${item.name}`;
      rec = { name: item.name, url, label: item.originalName || label, bytes: item.bytes, fromDataUri: p.fromDataUri, sourceUrl: p.sourceUrl };
    }
    assetMap.set(rec.name, rec);
    if (key) assetBySource.set(key, rec.url);
    return rec.url;
  };

  // 每次读取都走 window.bc.fetchHtmlResource；测试环境若缺这个 API，就回退成 fetch()。
  const fetchText: FetchText = async (url) => {
    try {
      if (window.bc?.fetchHtmlResource) {
        const r = await window.bc.fetchHtmlResource(url, 'text');
        return r.ok ? { ok: true, text: r.text || '', finalUrl: r.finalUrl || url } : { ok: false, error: r.error || '读取失败' };
      }
      const r = await fetch(url);
      if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
      return { ok: true, text: await r.text(), finalUrl: r.url || url };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  };
  const fetchBinary: FetchBinary = async (url) => {
    try {
      if (window.bc?.fetchHtmlResource) {
        const r = await window.bc.fetchHtmlResource(url, 'binary');
        return r.ok ? { ok: true, base64: r.base64 || '', mime: r.mime || '', finalUrl: r.finalUrl || url } : { ok: false, error: r.error || '读取失败' };
      }
      const r = await fetch(url);
      if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
      const ab = await r.arrayBuffer();
      let bin = '';
      const bytes = new Uint8Array(ab);
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return { ok: true, base64: btoa(bin), mime: r.headers.get('content-type') || '', finalUrl: r.url || url };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  };

  // ---------- 第 23 批（#5）：JS 引用的静态资源追踪（字符串字面量 / fetch JSON 里的图片路径） ----------
  // 只处理本地 file: 源；改写为 bc-img://asset/<hash>（导出时 siteWriter 会把 HTML 文本里的 bc-img 引用统一改成相对路径）。
  // 运行时还有 bridge/prelude 兜底（new Image / img.src / fetch / XHR / JSON 返回的路径）。
  const jsAssetMap: Record<string, string> = {};
  const JS_ASSET_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|woff2?|ttf|otf|eot|mp4|webm|ogv|mov|m4v|mp3|wav|ogg|flac|m4a|aac|opus|json|wasm)$/i;
  const mapJsAssetValue = async (rawVal: string, baseForValue: string): Promise<string> => {
    const val = String(rawVal || '').trim();
    if (!val || val.length > 500) return '';
    if (/^(?:data:|bc-img:|https?:|\/\/|#|mailto:|tel:|javascript:|blob:)/i.test(val)) return '';
    if (/\s/.test(val)) return '';
    const clean = val.split(/[?#]/)[0];
    if (!JS_ASSET_EXT.test(clean)) return '';
    let abs = '';
    try { abs = resolveImportRef(val, baseForValue, siteRoot); } catch { abs = ''; }
    if (!abs || !/^file:/i.test(abs)) return '';
    if (jsAssetMap[val] || jsAssetMap[abs]) return jsAssetMap[val] || jsAssetMap[abs];
    const r = await fetchBinary(abs);
    if (!r.ok || !r.base64) return '';
    const mapped = await registerAsset({ base64: r.base64, sourceUrl: abs, mime: r.mime || '', name: baseNameOf(abs, '脚本引用资源'), fromDataUri: false });
    if (!mapped) return '';
    jsAssetMap[val] = mapped;
    jsAssetMap[abs] = mapped;
    // fetch('/data.json')：JSON 里的图片/字体路径也登记进映射（JSON 文本不改，运行时按映射解析）
    if (/\.json$/i.test(clean)) {
      try {
        const text = new TextDecoder().decode(Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0)));
        await scanJsonAssetStrings(text, abs);
      } catch { /* JSON 解析失败不影响主流程 */ }
    }
    return mapped;
  };
  const scanJsonAssetStrings = async (text: string, baseForJson: string): Promise<void> => {
    try {
      const re = /"((?:\\.|[^"\\\r\n])*)"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const v = m[1];
        if (v && v.length <= 300 && JS_ASSET_EXT.test(v.split(/[?#]/)[0])) await mapJsAssetValue(v, baseForJson);
      }
    } catch { /* ignore */ }
  };
  const rewriteJsAssetLiterals = async (code: string, baseForCode: string, depth = 0): Promise<string> => {
    if (!code) return code;
    let out = code;
    const re = /(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;
    const hits: { full: string; value: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(out))) {
      const v = m[2];
      if (!v || v.length > 400) continue;
      if (/^(?:data:|bc-img:|https?:|\/\/|#|mailto:|tel:|javascript:|blob:)/i.test(v)) continue;
      if (/\s/.test(v)) continue;
      if (!JS_ASSET_EXT.test(v.split(/[?#]/)[0])) continue;
      hits.push({ full: m[0], value: v });
    }
    for (const h of hits) {
      const mapped = await mapJsAssetValue(h.value, baseForCode);
      if (!mapped) continue;
      const quote = h.full.startsWith("'") ? "'" : '"';
      out = out.split(h.full).join(quote + mapped + quote);
      void depth;
    }
    return out;
  };

  // ---------- ES module 依赖图内联（把相对 import 递归转成 data: URL，摆脱原目录/CORS） ----------
  const moduleCache = new Map<string, string>();
  const assetDataUrlCache = new Map<string, string>();
  const moduleBuilding = new Set<string>();
  const moduleFailed = new Set<string>();
  const rewriteModuleSpecifiers = async (code: string, moduleUrl: string, depth = 0): Promise<string> => {
    if (depth > 14) return code;
    const resolveSpec = async (spec: string): Promise<string> => {
      if (!moduleSpecNeedsInline(spec)) return spec;
      let abs = '';
      abs = resolveImportRef(spec, moduleUrl, siteRoot);
      if (!abs) return spec;
      if (moduleCache.has(abs)) return moduleCache.get(abs)!;
      if (moduleBuilding.has(abs) || moduleFailed.has(abs)) return abs;
      moduleBuilding.add(abs);
      try {
        const r = await fetchText(abs);
        if (!r.ok || r.text === undefined) {
          moduleFailed.add(abs);
          report0.failed.push(`模块读取失败：${baseNameOf(abs, abs)} ${r.error || ''}`.trim());
          return abs;
        }
        const child0 = await rewriteModuleSpecifiers(r.text, r.finalUrl || abs, depth + 1);
        const child = await rewriteJsAssetLiterals(child0, r.finalUrl || abs);
        const du = toJsDataUrl(child);
        moduleCache.set(abs, du);
        return du;
      } catch {
        moduleFailed.add(abs);
        return abs;
      } finally {
        moduleBuilding.delete(abs);
      }
    };
    let out = String(code || '');
    // 三种说明符：from "x" / import "x" / import("x")
    const patterns: RegExp[] = [
      /\bfrom\s*(['"])([^'"]+)\1/g,
      /\bimport\s*(['"])([^'"]+)\1/g,
      /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g
    ];
    for (const re of patterns) {
      const hits: { full: string; spec: string }[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(out))) hits.push({ full: m[0], spec: m[2] });
      for (const h of hits) {
        if (!moduleSpecNeedsInline(h.spec)) continue;
        const next = await resolveSpec(h.spec);
        if (next && next !== h.spec) out = out.split(h.full).join(h.full.replace(h.spec, next));
      }
    }
    // Vite 的资源引用：new URL("/assets/logo-xxx.png", import.meta.url) → 读字节内联成 data: URL
    // （内联 module 跑在 srcdoc 里，import.meta.url 已不是原站地址，不内联的话图片/字体就是断的）
    const assetUrlRe = /\bnew\s+URL\s*\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*\)/g;
    const assetHits: { full: string; spec: string }[] = [];
    let am: RegExpExecArray | null;
    while ((am = assetUrlRe.exec(out))) assetHits.push({ full: am[0], spec: am[2] });
    for (const h of assetHits) {
      if (!moduleSpecNeedsInline(h.spec)) continue;
      const abs = resolveImportRef(h.spec, moduleUrl, siteRoot);
      if (!abs) continue;
      let du = assetDataUrlCache.get(abs);
      if (!du) {
        const r = await fetchBinary(abs);
        if (r.ok && r.base64) {
          const mime = (r.mime || '').split(';')[0].trim() || mimeOfExtUrl(abs);
          du = `data:${mime};base64,${r.base64}`;
          assetDataUrlCache.set(abs, du);
        } else {
          report0.failed.push(`脚本资源读取失败：${baseNameOf(abs, abs)} ${r.error || ''}`.trim());
        }
      }
      if (du) out = out.split(h.full).join(`new URL(${JSON.stringify(du)}, import.meta.url)`);
    }
    return await rewriteJsAssetLiterals(out, moduleUrl);
  };

  // ---------- CSS：@import + url() 递归读取 ----------
  let styleCount = 0;
  const importVisited = new Set<string>();

  const processCss = async (css: string, cssBase: string, depth = 0): Promise<string> => {
    let out = String(css || '');
    if (!out) return out;
    // @import：递归拉取后原地展开（带 media 的包一层 @media）
    if (depth < 4) {
      const re = /@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)['"]?\s*\)?\s*([^;]*);/gi;
      const found: { full: string; ref: string; media: string }[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(out))) found.push({ full: m[0], ref: m[1], media: (m[2] || '').trim() });
      for (const f of found) {
        if (/^data:/i.test(f.ref)) {
          const d = parseDataUri(f.ref);
          if (!d) continue;
          const txt = d.base64 ? new TextDecoder().decode(Uint8Array.from(atob(d.base64), (c) => c.charCodeAt(0))) : '';
          const inner = await processCss(txt, cssBase, depth + 1);
          out = out.split(f.full).join(f.media ? `@media ${f.media}{${inner}}` : inner);
          continue;
        }
        const abs = resolveImportRef(f.ref, cssBase, siteRoot);
        if (importVisited.has(abs)) { out = out.split(f.full).join(''); continue; }
        importVisited.add(abs);
        const r = await fetchText(abs);
        if (!r.ok || !r.text) { report0.failed.push(`CSS @import 读取失败：${baseNameOf(abs, abs)} ${r.error || ''}`.trim()); out = out.split(f.full).join(''); continue; }
        const inner = await processCss(r.text, resFinal(r.finalUrl || abs), depth + 1);
        out = out.split(f.full).join(f.media ? `@media ${f.media}{${inner}}` : inner);
      }
    }
    // url(...)：data: → 素材；file/http → 读取 → 素材；全部改写成 bc-img://asset/…
    const urlRe = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
    const refs: { full: string; ref: string }[] = [];
    let um: RegExpExecArray | null;
    while ((um = urlRe.exec(out))) refs.push({ full: um[0], ref: um[2].trim() });
    for (const r of refs) {
      if (!r.ref || /^(#|about:|javascript:|blob:|bc-img:)/i.test(r.ref)) continue;
      if (r.ref.startsWith('data:')) {
        const d = parseDataUri(r.ref);
        if (!d) continue;
        const mime = d.mime;
        const label = `${mime.startsWith('image/') ? '内嵌图片' : (mime.startsWith('font/') ? '内嵌字体' : '内嵌资源')}-${assetSeq + 1}.${extOfMime(mime) || 'bin'}`;
        const url = await registerAsset({ base64: d.base64, mime, name: label, fromDataUri: true, dataSource: /^file:/i.test(cssBase) ? cssBase : baseUrl });
        if (url) out = out.split(r.full).join(`url("${url}")`);
        continue;
      }
      let abs = resolveImportRef(r.ref, cssBase, siteRoot) || resolve(r.ref);
      const url = await registerAsset({ sourceUrl: abs, name: baseNameOf(abs, `资源-${assetSeq + 1}`), fromDataUri: false, mime: extOfUrl(abs) === 'svg' ? 'image/svg+xml' : '' });
      if (url) out = out.split(r.full).join(`url("${url}")`);
    }
    return out;
  };
  const resFinal = (u: string) => u;

  onProgress({ phase: '读取样式与脚本…', percent: 12 });

  // ---------- 1) 外链样式表 → 内联 <style> ----------
  const styleLinks = Array.from(doc.querySelectorAll('link[rel~="stylesheet" i][href]'));
  for (const link of styleLinks) {
    const rawHref = link.getAttribute('href') || '';
    if (!rawHref.trim()) continue;
    let abs = '';
    let text = '';
    try {
      if (rawHref.startsWith('data:')) {
        abs = rawHref;
        const d = parseDataUri(rawHref);
        if (d) text = new TextDecoder().decode(Uint8Array.from(atob(d.base64), (c) => c.charCodeAt(0)));
      } else {
        abs = resolve(rawHref);
        const r = await fetchText(abs);
        if (r.ok && r.text !== undefined) { text = r.text; abs = r.finalUrl || abs; }
        else {
          report0.failed.push(`CSS 读取失败：${baseNameOf(abs, abs)} ${r.error || ''}`.trim());
          link.setAttribute('href', abs);
          continue;
        }
      }
    } catch (e) {
      report0.failed.push(`CSS 读取失败：${baseNameOf(rawHref, rawHref)} ${String((e as Error)?.message ?? e)}`);
      continue;
    }
    const cssBase = /^https?:|^file:/i.test(abs) ? abs : base;
    const css = await processCss(text, cssBase);
    const styleEl = doc.createElement('style');
    styleEl.setAttribute('data-bc-import-src', rawHref.slice(0, 300));
    const media = link.getAttribute('media');
    if (media) styleEl.setAttribute('media', media);
    styleEl.textContent = css;
    link.replaceWith(styleEl);
    styleCount += 1;
  }
  // 预加载 / 预取 / 预连接提示：单文件导入后资源都已内联，原提示只会残留 /assets/… 悬空引用 → 移除
  for (const l of Array.from(doc.querySelectorAll('link[rel]'))) {
    const rel = (l.getAttribute('rel') || '').toLowerCase();
    if (/(?:^|\s)(?:modulepreload|preload|prefetch|preconnect|dns-prefetch)(?:\s|$)/.test(rel)) l.remove();
  }

  // ---------- 2) 原有 <style>（head/body/svg 都处理） ----------
  const styleEls = Array.from(doc.querySelectorAll('style'));
  for (const s of styleEls) {
    const txt = s.textContent || '';
    if (!txt.trim()) continue;
    const cssBase = base;
    s.textContent = await processCss(txt, cssBase);
    styleCount += 1;
  }

  // ---------- 3) 外部 <script src> → 内联脚本 ----------
  let scriptCount = 0;
  const inlineScriptCount = Array.from(doc.querySelectorAll('script:not([src])')).length;
  const scriptEls = Array.from(doc.querySelectorAll('script[src]'));
  for (const s of scriptEls) {
    const rawSrc = s.getAttribute('src') || '';
    if (!rawSrc.trim()) continue;
    let abs = '';
    let text = '';
    try {
      if (rawSrc.startsWith('data:')) {
        abs = rawSrc;
        const d = parseDataUri(rawSrc);
        if (d) text = new TextDecoder().decode(Uint8Array.from(atob(d.base64), (c) => c.charCodeAt(0)));
      } else {
        abs = resolve(rawSrc);
        const r = await fetchText(abs);
        if (r.ok && r.text !== undefined) { text = r.text; abs = r.finalUrl || abs; }
        else { report0.failed.push(`JS 读取失败：${baseNameOf(abs, abs)} ${r.error || ''}`.trim()); s.setAttribute('src', abs); continue; }
      }
    } catch (e) {
      report0.failed.push(`JS 读取失败：${baseNameOf(rawSrc, rawSrc)} ${String((e as Error)?.message ?? e)}`);
      continue;
    }
    s.removeAttribute('src');
    s.removeAttribute('integrity');
    s.removeAttribute('crossorigin');
    s.removeAttribute('referrerpolicy');
    s.setAttribute('data-bc-import-src', rawSrc.slice(0, 300));
    const isModule = (s.getAttribute('type') || '').toLowerCase() === 'module';
    if (isModule && abs && !abs.startsWith('data:')) text = await rewriteModuleSpecifiers(text, abs);
    else if (!isModule) text = await rewriteJsAssetLiterals(text, abs && !abs.startsWith('data:') ? abs : base);
    s.textContent = safeInlineScript(text);
    scriptCount += 1;
  }
  // 内联脚本：module 的依赖图/资源字符串、普通脚本的资源字符串都处理
  for (const s of Array.from(doc.querySelectorAll('script:not([src])'))) {
    const type = (s.getAttribute('type') || '').toLowerCase();
    const txt = s.textContent || '';
    if (type === 'module') {
      s.textContent = safeInlineScript(await rewriteModuleSpecifiers(txt, base));
    } else if (txt && type !== 'importmap' && type !== 'application/json' && type !== 'application/ld+json') {
      s.textContent = safeInlineScript(await rewriteJsAssetLiterals(txt, base));
    }
  }
  // importmap：把映射到的本地/相对模块也转成 data URL（裸包名 three → 映射后就能在内联 module 里 import）
  for (const s of Array.from(doc.querySelectorAll('script[type="importmap" i]'))) {
    try {
      const map = JSON.parse(s.textContent || '{}');
      const rewriteMap = async (obj: Record<string, unknown>): Promise<void> => {
        for (const k of Object.keys(obj || {})) {
          const v = obj[k];
          if (typeof v === 'string') {
            if (moduleSpecNeedsInline(v)) obj[k] = await rewriteModuleSpecifiers(`import ${JSON.stringify(v)};`, base).then((x) => {
              const m = /import\s+"([^"]+)"/.exec(x);
              return m ? m[1] : v;
            });
          }
        }
      };
      if (map && typeof map === 'object') {
        if (map.imports) await rewriteMap(map.imports);
        if (map.scopes) for (const k of Object.keys(map.scopes)) await rewriteMap(map.scopes[k]);
        s.textContent = JSON.stringify(map);
      }
    } catch { /* importmap 不合法就保持原文 */ }
  }

  // ---------- 4) HTML 资源属性：img/src、srcset、poster、object data、embed src、SVG image ----------
  const REWRITE_HINT = 'data-bc-asset';
  const rewriteResource = async (el: Element, attr: string, isDataAllowed = true): Promise<boolean> => {
    const raw = el.getAttribute(attr) || '';
    if (!raw.trim()) return false;
    const val = raw.trim();
    if (/^(#|about:|javascript:|blob:|bc-img:)/i.test(val)) return false;
    if (val.startsWith('data:')) {
      if (!isDataAllowed) return false;
      const d = parseDataUri(val);
      if (!d) return false;
      const mime = d.mime;
      const label = `${mime.startsWith('image/') ? '内嵌图片' : (mime.startsWith('font/') ? '内嵌字体' : '内嵌资源')}-${assetSeq + 1}.${extOfMime(mime) || 'bin'}`;
      const url = await registerAsset({ base64: d.base64, mime, name: label, fromDataUri: true, dataSource: baseUrl });
      if (url) { el.setAttribute(attr, url); return true; }
      return false;
    }
    const abs = resolve(val);
    const url = await registerAsset({ sourceUrl: abs, name: baseNameOf(abs, `资源-${assetSeq + 1}`), fromDataUri: false });
    if (url) { el.setAttribute(attr, url); return true; }
    return false;
  };

  const allEls = Array.from(doc.querySelectorAll('*'));
  for (const el of allEls) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'img' || tag === 'source' || tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'image') {
      await rewriteResource(el, 'src');
      const srcset = el.getAttribute('srcset') || '';
      if (srcset.trim()) {
        if (srcset.trim().startsWith('data:')) {
          const one = await rewriteResource(el, 'srcset').catch(() => false);
          void one;
        } else {
          const parts = srcset.split(',').map((x) => x.trim()).filter(Boolean);
          const out: string[] = [];
          for (const part of parts) {
            const m = /^(\S+)(\s+.*)?$/.exec(part);
            if (!m) continue;
            const u = m[1];
            const desc = m[2] || '';
            const abs = resolve(u) || u;
            const url = await registerAsset({ sourceUrl: abs, name: baseNameOf(abs, `资源-${assetSeq + 1}`), fromDataUri: false });
            out.push((url || abs) + desc);
          }
          if (out.length) el.setAttribute('srcset', out.join(', '));
        }
      }
    } else if (tag === 'video' || tag === 'audio') {
      await rewriteResource(el, 'src');
      await rewriteResource(el, 'poster');
    } else if (tag === 'track') {
      await rewriteResource(el, 'src');
    } else if (tag === 'object') {
      await rewriteResource(el, 'data');
    } else if (tag === 'embed') {
      await rewriteResource(el, 'src');
    } else if (tag === 'image') {
      // SVG <image href / xlink:href>
      const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
      if (href) {
        const tmp = doc.createElement('span');
        tmp.setAttribute('data-href', href);
        const ok = await rewriteResource(tmp, 'data-href');
        if (ok) {
          const next = tmp.getAttribute('data-href') || '';
          el.setAttribute('href', next);
          try { el.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', next); } catch { /* ignore */ }
        }
      }
    } else if (tag === 'link') {
      const rel = (el.getAttribute('rel') || '').toLowerCase();
      if (rel.includes('icon') || rel.includes('apple-touch-icon')) {
        const href = el.getAttribute('href') || '';
        if (href) {
          const tmp = doc.createElement('span');
          tmp.setAttribute('data-href', href);
          if (await rewriteResource(tmp, 'data-href')) el.setAttribute('href', tmp.getAttribute('data-href') || href);
        }
      }
    } else if (tag === 'iframe') {
      const s = el.getAttribute('src') || '';
      if (s && !/^(about:|javascript:|data:)/i.test(s)) {
        const next = resolve(s);
        if (next) el.setAttribute('src', next);
      }
    }
    // 行内 style 的 url(...)
    const styleAttr = el.getAttribute('style') || '';
    if (styleAttr && /url\(/i.test(styleAttr)) {
      const processed = await processCss(styleAttr, base);
      el.setAttribute('style', processed);
    }
  }
  void REWRITE_HINT;

  // 去掉会拦我们自己内联脚本/样式的 CSP meta、会跳转的 refresh、title（由页面元信息接管）
  for (const meta of Array.from(doc.querySelectorAll('meta[http-equiv]'))) {
    const hv = (meta.getAttribute('http-equiv') || '').toLowerCase();
    if (hv === 'content-security-policy' || hv === 'refresh') meta.remove();
  }
  const titleEl = doc.querySelector('title');
  const title = (titleEl?.textContent || '').trim() || name.replace(/\.html?$/i, '') || '导入页面';
  if (titleEl) titleEl.remove();

  // 给没有 charset 的 head 补一个（导出器自己也有，但原 head 里 snippet 可能依赖）
  let headHtml = doc.head.innerHTML;
  // v0.4.7 第 6 轮：给原页面补一个 <base href=原始地址>（原本没有的话）——
  //   内联后的 module 脚本里 `import './x.js'`、脚本里 `fetch('data.json')` 仍按原站解析；
  //   图片/CSS 资源已被改写成 bc-img 素材，不受影响。
  if (base && !/<base\b/i.test(headHtml)) {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    headHtml = `<base href="${esc(base)}">\n` + headHtml;
  }
  const lang = doc.documentElement.getAttribute('lang') || '';
  const htmlAttrs: Record<string, string> = {};
  for (const a of Array.from(doc.documentElement.attributes)) htmlAttrs[a.name] = a.value;
  const bodyAttrs: Record<string, string> = {};
  for (const a of Array.from(doc.body.attributes)) bodyAttrs[a.name] = a.value;

  // v0.4.7 第 7 轮：原样式表里命中各元素的声明（只读基线，供右侧「CSS 样式属性」显示原站样式）
  const importedStyleRules = collectImportedStyleRules(doc);

  // ---------- 5) body DOM → 场景树 ----------
  onProgress({ phase: '生成元素树…', percent: 72 });
  const rawTags: Record<string, number> = {};
  let rawBlockCount = 0;
  let elementCount = 0;

  const MAP_TAGS = new Set<ElementType>([
    'div', 'section', 'header', 'nav', 'footer', 'main', 'article', 'aside', 'figure', 'blockquote',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'strong', 'em', 'mark', 'small', 'code', 'del', 'sup', 'sub',
    'img', 'a', 'button', 'input', 'textarea', 'label', 'ul', 'ol', 'li',
    'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'figcaption', 'hr', 'br', 'form', 'pre'
  ]);
  // 这些标签只有"只含文本"时才映射成场景元素；只要有元素子节点就整块保留原始 HTML
  // （h1 里嵌 <span>、p 里嵌 <a> 之类的常见结构，拆开会丢 CSS 选择器命中）
  const TEXT_ONLY_MAP = new Set<ElementType>(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'strong', 'em', 'mark', 'small', 'code', 'del', 'sup', 'sub', 'span', 'a', 'button', 'label']);
  const SAFE_ATTRS = new Set(['class', 'id', 'style', 'src', 'alt', 'href', 'placeholder', 'type', 'colspan', 'rowspan', 'scope', 'value']);

  const makeRaw = (html: string, tag: string): SceneElement => {
    rawBlockCount += 1;
    rawTags[tag] = (rawTags[tag] || 0) + 1;
    return { id: uuid(), type: 'html', children: [], style: {}, attrs: { rawHtml: html, rawTag: tag } };
  };
  const rawOuter = (el: Element): SceneElement => makeRaw(el.outerHTML, el.tagName.toLowerCase());

  const mapEl = (el: Element): SceneElement | null => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'link' || tag === 'meta' || tag === 'base' || tag === 'title') {
      // head 里的这些已处理进 headHtml；body 里的（script/style）保留原位
      if (tag === 'script' || tag === 'style') return rawOuter(el);
      return null;
    }
    if (!MAP_TAGS.has(tag as ElementType)) return rawOuter(el);
    // 属性里只要有不认识的（data-*/aria-*/target/name/loading/width/height…）就整块保留，保真优先
    for (const a of Array.from(el.attributes)) {
      if (a.name.startsWith('data-bc-')) continue;
      if (!SAFE_ATTRS.has(a.name)) return rawOuter(el);
    }
    // 特殊标签再收紧：input/button/form/textarea 的 type 由 exporter 支持情况有限
    if ((tag === 'input' || tag === 'textarea') && el.hasAttribute('value')) return rawOuter(el);
    if (tag === 'input' && !['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes((el.getAttribute('type') || 'text').toLowerCase())) return rawOuter(el);
    if (tag === 'a' && el.hasAttribute('href') && /\s/.test(el.getAttribute('href') || '')) return rawOuter(el);

    // 子节点：纯元素 / 纯文本 / 混合
    const childEls = Array.from(el.children);
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim() !== '');
    if (TEXT_ONLY_MAP.has(tag as ElementType) && childEls.length > 0) return rawOuter(el);
    if (childEls.length > 0 && hasText) return rawOuter(el); // 混合内容：原文保留，避免顺序丢失
    const childNodes: SceneElement[] = [];
    let hadDesc = false;
    if (childEls.length > 0) {
      for (const c of childEls) {
        const m = mapEl(c);
        if (m) { childNodes.push(m); hadDesc = true; }
        else if (c.tagName.toLowerCase() !== 'link' && c.tagName.toLowerCase() !== 'meta') { hadDesc = true; }
      }
    }
    let text: string | undefined;
    if (childEls.length === 0) {
      const t = el.textContent || '';
      if (t) text = t;
    }
    if (hadDesc && childNodes.length === 0) return rawOuter(el);

    const attrs: Record<string, string | undefined> = {};
    const cls = el.getAttribute('class');
    if (cls) attrs.className = cls;
    const id = el.getAttribute('id');
    if (id) attrs.id = id;
    // v0.4.7 第 7 轮：原行内 style 解析进元素自己的 style（右侧「CSS 样式属性」才看得到、改得动）；
    //   模型表达不了的（!important / 复杂 background / font 简写…）留在 rawStyle 原样输出。
    //   keepInline 标记：导出时仍按行内优先级输出，不生成类规则（同 class 不同行内值的元素互不覆盖）。
    let elementStyle: Record<string, string> = {};
    const styleAttr = (el.getAttribute('style') || '').trim();
    if (styleAttr) {
      const parsedStyle = parseInlineStyleToScene(styleAttr);
      elementStyle = parsedStyle.style;
      if (parsedStyle.rest) attrs.rawStyle = parsedStyle.rest;
    }
    // 所有导入的可编辑元素，之后的样式修改都按行内覆盖输出（盖过原页面类规则，且不破坏原 CSS 的响应式/伪类）
    attrs.keepInline = '1';
    if (tag === 'img') { attrs.src = el.getAttribute('src') || ''; attrs.alt = el.getAttribute('alt') || ''; }
    if (tag === 'a') attrs.href = el.getAttribute('href') || '';
    if (tag === 'input') { attrs.typeAttr = el.getAttribute('type') || 'text'; if (el.getAttribute('placeholder')) attrs.placeholder = el.getAttribute('placeholder') || ''; }
    if (tag === 'textarea') { if (el.getAttribute('placeholder')) attrs.placeholder = el.getAttribute('placeholder') || ''; }
    if (tag === 'button' && el.getAttribute('type')) attrs.typeAttr = el.getAttribute('type') || '';
    if (tag === 'th' || tag === 'td') {
      if (el.getAttribute('colspan')) attrs.colspan = el.getAttribute('colspan') || '';
      if (el.getAttribute('rowspan')) attrs.rowspan = el.getAttribute('rowspan') || '';
    }
    if (tag === 'th' && el.getAttribute('scope')) attrs.scope = el.getAttribute('scope') || '';
    if (tag === 'form') { /* action/method 等属性会被上面判成 raw */ }

    elementCount += 1;
    const importedStyle = computeImportedBaseline(el, importedStyleRules);
    return {
      id: uuid(),
      type: tag as ElementType,
      text,
      children: childNodes,
      style: elementStyle,
      importedStyle: Object.keys(importedStyle).length > 0 ? importedStyle : undefined,
      attrs: Object.keys(attrs).length ? attrs : undefined
    };
  };

  const bodyChildren: SceneElement[] = [];
  for (const node of Array.from(doc.body.childNodes)) {
    if (node.nodeType === 1) {
      const m = mapEl(node as Element);
      if (m) bodyChildren.push(m);
    } else if (node.nodeType === 3) {
      const t = node.textContent || '';
      if (t.trim()) bodyChildren.push(makeRaw(escapeHtmlText(t), '#text'));
    }
  }

  // ---------- 6) 汇总 ----------
  const assets = Array.from(assetMap.values());
  const base64AssetCount = assets.filter((a) => a.fromDataUri).length;
  const scripts: ImportedDoc['scripts'] = [];
  for (const s of Array.from(doc.querySelectorAll('script:not([src])'))) {
    scripts.push({
      id: uuid(),
      code: s.textContent || '',
      type: s.getAttribute('type') || undefined,
      where: (s.closest('head') ? 'head' : 'body')
    });
  }
  const importedDoc: ImportedDoc = {
    version: 1,
    jsAssetMap: Object.keys(jsAssetMap).length > 0 ? jsAssetMap : undefined,
    sourceName: name,
    originalPath: src.path,
    baseUrl,
    title,
    lang,
    htmlAttrs,
    bodyAttrs,
    // v0.4.7 第 6 轮：head 里若有 <meta charset>，避免在 UTF-8 文档中段再出现 charset 造成歧义 —— 去掉
    headHtml: headHtml.replace(/<meta[^>]+charset\s*=[^>]*>/gi, ''),
    scripts,
    rawBlocks: [],
    stats: {
      elements: elementCount,
      rawBlocks: rawBlockCount,
      styles: styleCount,
      scripts: scriptCount + inlineScriptCount,
      assets: assets.length,
      base64Assets: base64AssetCount,
      failed: report0.failed
    },
    importedAt: new Date().toISOString()
  };

  const assetEntries = assets.map((a) => ({
    name: a.name,
    src: a.url,
    originalPath: a.originalPath || '',
    inlineSourcePath: a.inlineSourcePath || '',
    sourceKind: a.sourceKind,
    sourceUrl: a.sourceUrl,
    hash: a.hash,
    mime: a.mime,
    bytes: a.bytes,
    fromHtml: true,
    fromDataUri: a.fromDataUri,
    label: a.label
  }));
  // 注册素材来源（协议层按需直接读原文件 / 原 HTML 里的 data URI / 原 URL；不复制、不进全局库）
  try {
    const regFn = (window.bc as unknown as { registerAssetSources?: (l: unknown) => Promise<unknown> })?.registerAssetSources;
    if (typeof regFn === 'function') await regFn(assetEntries);
  } catch { /* 注册失败不影响导入；App 的 sweep 还会再注册 */ }
  const scene: SceneGraph = {
    root: {
      id: 'root', type: 'div', children: bodyChildren,
      style: { width: '100%', minHeight: '600px', backgroundColor: '#ffffff' }
    },
    selectedId: null,
    selectedIds: [],
    tokens: [],
    assetMode: 'ref',
    embeddedAssets: assetEntries,
    projectAssets: assetEntries,
    importedDoc
  };

  const report: HtmlImportReport = {
    sourceName: name,
    title,
    elementCount,
    rawBlockCount,
    styleCount,
    scriptCount: scriptCount + inlineScriptCount,
    assetCount: assets.length,
    base64AssetCount,
    failed: report0.failed,
    rawTags,
    ms: Date.now() - t0
  };
  onProgress({ phase: '整理素材与脚本…', percent: 96 });
  return { scene, assets, report };
}
