// ============================================================================
// BlockCanvas · 网页版素材引用解析（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 解决的问题（用户真机反馈）：「浏览器版本能设置动态壁纸（背景模式视频），
// 但导入之后不行了」。
//
// 根因：网页端的 pickImageSrc / pickMediaSrc 以前返回 `URL.createObjectURL()` 的
// blob: 地址，并被**直接写进场景**（attrs.src）。blob URL 只活在这个页面的内存里：
// 页面一重载、或者那个 Blob 对象被回收，图/视频就全没了 —— 保存下来的工程里
// 只有一个下次必然失效的字符串。
//
// 现在的分工（与桌面端完全同构）：
//   · 场景里存**容器内引用** `bc-img://asset/<sha1>.<ext>`（桌面端写进 .bcproj 的
//     就是它，两端备份才能互导）；
//   · 素材字节放在宿主存储里（网页端 = IndexedDB assets，桌面端 = 缓存目录 + 自定义协议）；
//   · 渲染时临时换成宿主能直接加载的地址：桌面端协议原样服务，网页端换成 objectURL。
//
// 为什么把它做成 hook 而不是在渲染函数里直接 await：
//   React 的 render 必须是同步的。这里返回"解析中 = undefined"，调用方据此**先不挂
//   src / 先不画图**（`<img src="">` 会去请求当前页面，比不挂还糟），解析完成后
//   通过订阅触发一次重渲染再挂上去。
//
// 缓存为什么只存 URL 字符串、不存 Blob：
//   Blob 常驻会把整个素材库一直压在内存里；objectURL 背后指向的 Blob 由 IndexedDB
//   的记录持有，页面重载后重新解析一遍即可（本来也不需要跨会话）。
// ============================================================================
import { useEffect, useMemo, useState } from 'react';

/** 容器内引用前缀 —— 必须与桌面端 src/main/assets.ts 的 ASSET_PREFIX 一字不差 */
export const ASSET_PREFIX = 'bc-img://asset/';

/** 引用的正文：`bc-img://asset/<名字>`，允许后面带 ?thumb=… 之类的查询串 */
const REF_RE = /bc-img:\/\/asset\/([^"'\\()\s?#]+)/g;

/** 名字 → 可直接交给 <img>/<video>/CSS 的地址（同名只解析一次） */
const urlCache = new Map<string, string>();
/** 正在解析的名字 → promise（同一张图被 50 个元素引用时只读一次库） */
const pending = new Map<string, Promise<void>>();
/** 解析完成（成功或失败）后通知所有 hook 重渲染 */
const listeners = new Set<() => void>();

/** 当前是不是浏览器宿主（桌面端的 bc-img:// 由自定义协议服务，不需要这一步） */
function isWebHost(): boolean {
  try {
    return document.documentElement.getAttribute('data-bc-host') === 'browser';
  } catch {
    return false;
  }
}

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* 单个订阅者出错不影响别人 */ }
  }
}

/** 订阅"某个素材解析好了"。返回当前版本号，用于让 useMemo 重算。 */
function useAssetVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const fn = () => setVersion((n) => n + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return version;
}

/**
 * 从引用里取出素材名（不是容器内引用就返回空串）。
 * 这里只认 `bc-img://asset/`：`bc-img://file/<本机绝对路径>` 在网页端根本读不到，
 * 交回原样让浏览器自己失败，比偷偷换成空串更好排查。
 */
export function assetNameOf(ref: string | null | undefined): string {
  const s = String(ref ?? '').trim();
  if (!s.startsWith(ASSET_PREFIX)) return '';
  let name = s.slice(ASSET_PREFIX.length);
  const cut = name.search(/[?#]/);
  if (cut >= 0) name = name.slice(0, cut);
  try { name = decodeURIComponent(name); } catch { /* 不是百分号转义就照原样用 */ }
  if (!name || name.startsWith('/') || name.includes('..')) return '';
  return name;
}

/** 这段文本里出现了哪些素材名（去重；CSS / HTML / JSON 都能用） */
export function assetNamesIn(text: string): string[] {
  const out = new Set<string>();
  if (!text || text.indexOf(ASSET_PREFIX) < 0) return [];
  REF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REF_RE.exec(text))) {
    let name = m[1];
    try { name = decodeURIComponent(name); } catch { /* 忽略 */ }
    if (name && !name.includes('..')) out.add(name);
  }
  return [...out];
}

/**
 * 确保某个素材的 URL 已经在缓存里。
 * 宿主方法 `assetSrc` 内部还有一层缓存（同名只 createObjectURL 一次），这里只负责
 * "触发 + 等结果 + 通知界面"。
 */
function ensure(name: string): Promise<void> {
  if (!name || urlCache.has(name)) return Promise.resolve();
  const running = pending.get(name);
  if (running) return running;
  const task = (async () => {
    try {
      const ref = ASSET_PREFIX + name;
      const fn = window.bc?.assetSrc;
      if (typeof fn === 'function') {
        const url = await fn(ref);
        // 只接受浏览器真能加载的地址（空串 = 库里没有这个素材，保持"未解析"）
        if (url && /^(blob:|data:|https?:)/i.test(url)) urlCache.set(name, url);
      }
    } catch {
      /* 读库失败 → 保持未解析，界面不挂 src，下次进入会再试 */
    } finally {
      pending.delete(name);
      notify();
    }
  })();
  pending.set(name, task);
  return task;
}

/**
 * 把一个引用解析成当前宿主能加载的地址。
 *
 * 返回 undefined = **还在解析**（调用方必须当"没有 src"处理，不要挂空 src）。
 * 非容器内引用（https / data / blob / 本地路径）原样返回，不改写任何行为。
 */
export function useAssetSrc(ref: string | null | undefined): string | undefined {
  const raw = String(ref ?? '');
  // 只订阅、不取值：解析完成会触发重渲染，下面直接读缓存即可
  useAssetVersion();
  const web = isWebHost();
  const name = web ? assetNameOf(raw) : '';

  useEffect(() => {
    if (name) void ensure(name);
  }, [name]);

  if (!web) return raw || undefined;
  if (!name) return raw || undefined;
  return urlCache.get(name);
}

/** 解析中的 CSS 占位地址：data: 不会被当成网络请求，也画不出东西（等价于"暂时没有背景"） */
const PENDING_URL = 'data:,';

/** 用缓存把文本里的所有引用换掉；还没解析好的用占位地址顶上 */
function replaceRefs(text: string, missing = ''): string {
  REF_RE.lastIndex = 0;
  return text.replace(REF_RE, (whole, name: string) => {
    let clean = name;
    try { clean = decodeURIComponent(name); } catch { /* 忽略 */ }
    return urlCache.get(clean) ?? missing ?? whole;
  });
}

/**
 * CSS 文本里的素材引用解析（元素的 class 规则 / body 背景图 / 用户全局 CSS 都走这里）。
 *
 * 与 useAssetSrc 的"解析中不给值"不同：CSS 里的 url(bc-img://…) 如果原样注入，
 * 浏览器会真的去发一个必然失败的请求（探针的"完全离线"断言会抓到它），
 * 所以这里**先换成 data: 占位**，解析完再换成 objectURL —— 全程没有坏请求。
 */
export function useResolvedAssetRefs(text: string | null | undefined): string {
  const raw = String(text ?? '');
  const version = useAssetVersion();
  const web = isWebHost();
  const names = useMemo(() => (web ? assetNamesIn(raw) : []), [web, raw]);

  useEffect(() => {
    if (!web) return;
    for (const n of names) void ensure(n);
  }, [web, names]);

  return useMemo(() => {
    if (!web || names.length === 0) return raw;
    return replaceRefs(raw, PENDING_URL);
    // version 只是"缓存变了要重算"的信号
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [web, raw, names, version]);
}

/** 清掉解析缓存（探针 / 单元测试用；界面不需要调用 —— objectURL 复用才是省的） */
export function clearWebAssetCache(): void {
  urlCache.clear();
  pending.clear();
  notify();
}