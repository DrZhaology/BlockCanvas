// ============================================================================
// BlockCanvas · 网页版文档的在线来源（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户原话：「三份使用手册不再打包进产物，改由 jsDelivr 直接读 github.com/DrZhaology/BlockCanvas
//   仓库中的文档并渲染。」
//
// 四条设计取舍（都是踩过的坑）：
//
// 1. **v0.4.7 第 16 批改了兜底策略**（用户："这三份文档都特别大，直接把它们从单文件的 HTML
//    中删除，不要再加入了，直接通过那个 CDN 来读；如果超时了很久、读不到，那么就直接放弃，
//    显示无法查看"）：网页版**不再**回落到内联副本 —— 内联正文已经从网页产物里删掉了
//    （见 `docBundled.web.ts`）。所以这里拿不到就是"拿不到"，交给界面显示失败态。
//    桌面端根本不会走这条路径（它读本地/内联，一步都不联网）。
// 2. **先 main 再 alpha**：仓库默认分支才是发给用户的那份文档；alpha 只有我们自己
//    领先时才不同。两档都 404 才算失败。
// 3. **超时要短**（5s 封顶，两个 ref 合计）：文档是"点开就想看"的东西，
//    等 10 秒不如直接告诉用户"没连上，可以重试"。
// 4. **不 import docSearch**：这个模块只用调用方传进来的 { key, fileName }，自己不认识
//    三份文档是谁 —— 于是它不依赖 `?raw`，可以在 Node 里用桩 fetch 直接单测
//    （见 tests/unit/web-docs.test.mjs）。
// ============================================================================

/** jsDelivr 的 GitHub 镜像：`gh/<owner>/<repo>@<ref>/<path>` */
const CDN_BASES = [
  'https://cdn.jsdelivr.net/gh/DrZhaology/BlockCanvas@main/',
  'https://cdn.jsdelivr.net/gh/DrZhaology/BlockCanvas@alpha/'
];

/**
 * 单次请求的超时。两个来源各试一次 → 最坏 10s 就彻底放弃（用户："超时了很久就直接放弃"）。
 * 第 16 批从 4s 提到 5s：4s 在国内 CDN 抖动时太容易误杀，而 5s×2 仍在"能等"的范围里。
 */
const FETCH_TIMEOUT_MS = 5000;

export interface DocSource {
  key: string;
  /** 仓库内路径，如 docs/使用手册.md */
  fileName: string;
}

/** 是否网页版（单文件产物里才有意义；桌面版读本地更准，不需要走网络） */
export function isWebHost(): boolean {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-bc-host') === 'browser';
}

/** 内存缓存：key = 文件名（含 docs/ 前缀），value = 正文或 null（失败也记，避免反复重试） */
const cache = new Map<string, string | null>();

/** 只测了逻辑，导出给单测重置用 */
export function clearDocCache(): void {
  cache.clear();
}

async function fetchOne(fileName: string): Promise<string | null> {
  if (cache.has(fileName)) return cache.get(fileName) ?? null;
  for (const base of CDN_BASES) {
    const url = base + fileName;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const setT = typeof window !== 'undefined' ? window.setTimeout.bind(window) : setTimeout;
    const clrT = typeof window !== 'undefined' ? window.clearTimeout.bind(window) : clearTimeout;
    const timer = ctrl ? setT(() => ctrl.abort(), FETCH_TIMEOUT_MS) : 0;
    try {
      const res = await fetch(url, { signal: ctrl?.signal });
      if (!res.ok) continue;        // 404 → 换下一个 ref 再试
      const text = await res.text();
      if (text && text.trim().length > 20) {
        cache.set(fileName, text);
        return text;
      }
    } catch {
      // 超时 / 断网 / CORS：换下一个来源；都失败就用内置版
    } finally {
      if (timer) clrT(timer);
    }
  }
  cache.set(fileName, null);
  return null;
}

/** 拉多份文档（并行）；返回拿到的那些，没拿到的键不出现 → 调用方显示"无法查看" */
export async function fetchDocsFromCdn<T extends DocSource>(
  docs: readonly T[]
): Promise<Partial<Record<T['key'], string>>> {
  const pairs = await Promise.all(docs.map(async (d) => [String(d.key), await fetchOne(d.fileName)] as const));
  const out: Record<string, string> = {};
  for (const [key, text] of pairs) if (text) out[key] = text;
  return out as Partial<Record<T['key'], string>>;
}

/** 给页面用的包装：与 docSearch.DOCS 的形状对齐（key 是 DocKey） */
export function fetchAllDocsFromCdn(): Promise<Partial<Record<'intro' | 'manual' | 'history', string>>> {
  return import('./docSearch').then((m) => fetchDocsFromCdn(m.DOCS));
}

/**
 * 去掉缓存后再拉一次（界面上的「重试」按钮用）。
 * 为什么单独给一个函数：`fetchOne` 会把失败也记进缓存（避免自动重试风暴），
 * 用户主动点重试时必须先清掉那条失败记录。
 */
export function retryDocsFromCdn(
  docs: readonly DocSource[]
): Promise<Partial<Record<string, string>>> {
  for (const d of docs) cache.delete(d.fileName);
  return fetchDocsFromCdn(docs) as Promise<Partial<Record<string, string>>>;
}
