// ============================================================================
// BlockCanvas · HTML 逆向导入的 URL 解析（v0.4.7 第 7 轮）
// ----------------------------------------------------------------------------
// 纯函数、零依赖：Node 单测（tests/unit/html-import-url.test.mjs）直接 import，
// 渲染层 lib/htmlImport.ts 也用同一份 —— 两边口径永远一致。
//
// 本地导入（file:）的规则：
//   · 文档地址 = src.baseUrl（主进程 pathToFileURL() 已编码）或 src.path 自己拼 file://；
//   · 站点根 siteRoot = HTML 文件所在目录；
//   · 根相对引用 /assets/index.css → siteRoot/assets/index.css（不是磁盘根 file:///C:/assets/…）；
//   · 相对引用 ./x、../x → 按 base（文档 / CSS 文件 / 模块文件 / <base href> 结果）解析；
//   · 协议相对 //cdn… → 本地导入默认跟 https:，不能变成 file://cdn…。
// http(s) 导入沿用浏览器标准 URL 语义。
// ============================================================================

export interface ImportBaseSource {
  baseUrl?: string;
  path?: string;
}

/** 本地路径 → file:// URL（逐段 percent-encode）；已经在编码态的东西不要走这里 */
export function pathToFileUrlLoose(rawPath: string): string {
  let p = String(rawPath || '').replace(/\\/g, '/');
  if (!p) return '';
  // 注意：不能把 C:/… 当成 "c:" 协议 —— 盘符路径走下面的 Windows 分支
  if (/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(p)) return p;
  let prefix = 'file:///';
  let rest = p;
  if (/^[a-zA-Z]:\//.test(p)) {
    prefix = 'file:///' + p.slice(0, 2);
    rest = p.slice(2);
  } else if (p.startsWith('//')) {
    const m = /^\/\/([^/]+)(\/.*)?$/.exec(p);
    prefix = 'file://' + (m ? m[1] : '');
    rest = m && m[2] ? m[2] : '/';
  } else if (p.startsWith('/')) {
    prefix = 'file://';
    rest = p;
  } else {
    rest = '/' + p;
  }
  const enc = rest.split('/').map((seg) => {
    try { return encodeURIComponent(seg); } catch { return seg; }
  }).join('/');
  return prefix + enc;
}

/**
 * 文档 base 归一化：src.baseUrl 已是合法 URL（pathToFileURL 已编码）时只做 URL 规范化，
 * 不再 encodeURI（那会把 %20 变成 %2520）；只有缺 baseUrl、退回 src.path 时才自己拼。
 */
export function normalizeImportBaseUrl(src: ImportBaseSource): string {
  let raw = String(src.baseUrl || '').trim();
  if (raw) {
    raw = raw.replace(/\\/g, '/');
    if (raw.startsWith('//')) raw = 'https:' + raw;
    else if (/^[a-zA-Z]:\//.test(raw) || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) raw = pathToFileUrlLoose(raw);
    try { raw = new URL(raw).href; } catch { /* 保留 */ }
    return raw;
  }
  const p = String(src.path || '').trim();
  return p ? pathToFileUrlLoose(p) : '';
}

/** 站点根：本地导入（file:）= HTML 文件所在目录；http(s) = 源站根 */
export function siteRootOf(baseUrl: string): string {
  try {
    const u = new URL(baseUrl);
    if (u.protocol === 'file:') return u.href.endsWith('/') ? u.href : new URL('./', u.href).href;
    return u.origin && u.origin !== 'null' ? u.origin + '/' : '';
  } catch { return ''; }
}

/**
 * 导入管线统一的引用解析（HTML 属性 / CSS url() / @import / JS module 说明符 / <base href> 共用）。
 */
export function resolveImportRef(ref: string, base: string, siteRoot: string): string {
  const raw = String(ref || '').trim();
  if (!raw) return '';
  const r = /^data:/i.test(raw) ? raw : raw.replace(/\\/g, '/');
  if (r.startsWith('//')) {
    let proto = 'https:';
    try { if (/^https?:/i.test(base)) proto = new URL(base).protocol; } catch { /* ignore */ }
    try { return new URL(proto + r).href; } catch { return r; }
  }
  if (r.startsWith('/') && siteRoot.startsWith('file:')) {
    try { return new URL(r.replace(/^\/+/, ''), siteRoot).href; } catch { return r; }
  }
  try { return new URL(r, base || undefined).href; } catch { return r; }
}
