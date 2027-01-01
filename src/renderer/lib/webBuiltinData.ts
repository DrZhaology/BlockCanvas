// ============================================================================
// BlockCanvas · 网页版内置模板与插件（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 用户原话：「网页版内置自研模板与插件，暂不打算支持第三方插件」。
//
// 问题在哪：桌面端的模板/插件是主进程从磁盘目录读的 ——
//   ① 仓库根目录 `builtin-extensions/` 的那份是**种子**，启动时被拷进 `data/extensions/`；
//   ② 渲染层只认三条通道：`scanExtensions()`、`readTemplate()`、`getPluginSource()`。
// 网页版是**单个 HTML 文件**，没有任何磁盘目录可读，所以这三条以前全部返回空
// （见 src/adapter/browser.ts 里那三个 stub），模板库和扩展页在网页版永远是空的。
//
// 做法：用 `?raw` 把自研扩展的**构建期内容**直接打进产物，变成一个常量表；
// 再由 lib/webBuiltins.ts 把宿主那三个方法换成本文件的读取实现。
// 行为与桌面端一致的地方（刻意对齐）：
//   · 模板按 manifest.templates[] 的顺序/分类/描述出现，和资源包清单是同一份数据；
//   · 插件源码仍以"源码字符串"交给 new Function 求值（与桌面端同一条插件宿主路径）；
//   · 禁用状态只影响"是否出现"，不删任何东西。
//
// ⚠ 已知且是设计要求的行为：`?raw` 是**构建期**快照 —— 改了 `builtin-extensions/` 里的
//   文件，必须重新 `pnpm build:web` 才会反映到产物里。开发时直接改产物 HTML 里的内容
//   不会生效，别把它当成"读磁盘"来用。
//
// 体积：全部内置资源都是文本（14 个模板 JSON 约 110KB + 插件 9.5KB），没有任何图片
// 二进制，所以不需要"大图外链/压缩"这类策略；产物仍是单文件。
// ============================================================================

import resourceManifestRaw from '../../../builtin-extensions/resources/showcase-templates/manifest.json?raw';
import heroSplitRaw from '../../../builtin-extensions/resources/showcase-templates/templates/hero-split.json?raw';
import logoCloudRaw from '../../../builtin-extensions/resources/showcase-templates/templates/logo-cloud.json?raw';
import statisticsRaw from '../../../builtin-extensions/resources/showcase-templates/templates/statistics.json?raw';
import featuresRaw from '../../../builtin-extensions/resources/showcase-templates/templates/features.json?raw';
import landingHeroRaw from '../../../builtin-extensions/resources/showcase-templates/templates/landing-hero.json?raw';
import ctaRaw from '../../../builtin-extensions/resources/showcase-templates/templates/cta.json?raw';
import pricingRaw from '../../../builtin-extensions/resources/showcase-templates/templates/pricing.json?raw';
import testimonialsRaw from '../../../builtin-extensions/resources/showcase-templates/templates/testimonials.json?raw';
import teamRaw from '../../../builtin-extensions/resources/showcase-templates/templates/team.json?raw';
import faqRaw from '../../../builtin-extensions/resources/showcase-templates/templates/faq.json?raw';
import blogGridRaw from '../../../builtin-extensions/resources/showcase-templates/templates/blog-grid.json?raw';
import navbarRaw from '../../../builtin-extensions/resources/showcase-templates/templates/navbar.json?raw';
import footerRaw from '../../../builtin-extensions/resources/showcase-templates/templates/footer.json?raw';
import cardRowRaw from '../../../builtin-extensions/resources/showcase-templates/templates/card-row.json?raw';

import pluginManifestRaw from '../../../builtin-extensions/plugins/dark-mode/manifest.json?raw';
import pluginSourceRaw from '../../../builtin-extensions/plugins/dark-mode/index.js?raw';

/**
 * manifest 里的 `file` 字段 → 构建期抓到的源码。
 *
 * 键必须与 manifest 一字不差（含 `templates/` 前缀）：两边对不上时
 * readTemplate 会返回"内置模板文件缺失"，比静默给空树好排查。
 */
const TEMPLATE_RAW: Record<string, string> = {
  'templates/hero-split.json': heroSplitRaw,
  'templates/logo-cloud.json': logoCloudRaw,
  'templates/statistics.json': statisticsRaw,
  'templates/features.json': featuresRaw,
  'templates/landing-hero.json': landingHeroRaw,
  'templates/cta.json': ctaRaw,
  'templates/pricing.json': pricingRaw,
  'templates/testimonials.json': testimonialsRaw,
  'templates/team.json': teamRaw,
  'templates/faq.json': faqRaw,
  'templates/blog-grid.json': blogGridRaw,
  'templates/navbar.json': navbarRaw,
  'templates/footer.json': footerRaw,
  'templates/card-row.json': cardRowRaw
};

interface RawManifest {
  id?: string;
  name?: string;
  version?: string;
  author?: string;
  description?: string;
  type?: string;
  main?: string;
  apiVersion?: string;
  permissions?: string[];
  categories?: Array<{ id?: string; name?: string; description?: string }>;
  templates?: Array<{ id?: string; name?: string; description?: string; category?: string; file?: string }>;
}

/** 解析一次就缓存：内置数据在进程内不会变，反复 JSON.parse 只是浪费启动时间 */
let resManifest: RawManifest | null | undefined;
let plugManifest: RawManifest | null | undefined;
const treeCache = new Map<string, unknown>();

function parseManifest(raw: string): RawManifest | null {
  try {
    const m = JSON.parse(raw) as RawManifest;
    return m && typeof m === 'object' ? m : null;
  } catch {
    // manifest 是构建期打进产物的，坏了属于打包事故 —— 返回 null 让界面显示"没有内置扩展"，
    // 而不是抛异常把整个扩展页打崩。
    return null;
  }
}

function resourceManifest(): RawManifest | null {
  if (resManifest === undefined) resManifest = parseManifest(resourceManifestRaw);
  return resManifest;
}

function pluginManifest(): RawManifest | null {
  if (plugManifest === undefined) plugManifest = parseManifest(pluginManifestRaw);
  return plugManifest;
}

const str = (v: unknown, fallback = ''): string => (v === undefined || v === null ? fallback : String(v));

// ============ 启停状态（桌面端用 `.disabled` 空文件，网页端用 localStorage） ============
// 为什么不用 IndexedDB：启停只是界面偏好，几十字节的东西不值得开一次异步事务；
// 而 localStorage 是同步的，scanExtensions 能在同一个 tick 里给出正确结果。
const offKey = (kind: 'plugins' | 'resources', id: string) => `bc-ext-off:${kind}:${id}`;

export function isBuiltinEnabled(kind: 'plugins' | 'resources', id: string): boolean {
  try {
    return localStorage.getItem(offKey(kind, id)) !== '1';
  } catch {
    // 隐私模式/存储被禁：按"启用"处理 —— 内置内容本来就该在，别因为读不到偏好就消失
    return true;
  }
}

/** 与桌面端 ext:set-enabled 同语义：只改"藏不藏"，不动任何内容 */
export function setBuiltinEnabled(
  kind: 'plugins' | 'resources',
  id: string,
  enabled: boolean
): { ok: boolean; error?: string } {
  if (!builtinExists(kind, id)) return { ok: false, error: '扩展不存在' };
  try {
    if (enabled) localStorage.removeItem(offKey(kind, id));
    else localStorage.setItem(offKey(kind, id), '1');
    return { ok: true };
  } catch {
    return { ok: false, error: '这个浏览器不允许写本地存储（隐私模式？）' };
  }
}

function builtinExists(kind: 'plugins' | 'resources', id: string): boolean {
  if (kind === 'plugins') return str(pluginManifest()?.id) === id;
  return str(resourceManifest()?.id) === id;
}

// ============ 三条宿主通道的网页版实现 ============

/**
 * `ext:scan` 的网页版：形状与 main/ipc/extensions.ts 的 scanExtensions() 完全一致
 * （渲染层的 ScanResult 类型只有一份，形状错了 TS 会当场报出来）。
 */
export function builtinScan(): ScanResult {
  const res = resourceManifest();
  const plug = pluginManifest();
  const resources: ScanResult['resources'] = [];
  const plugins: ScanResult['plugins'] = [];
  const errors: string[] = [];

  if (res) {
    const id = str(res.id, 'showcase-templates');
    resources.push({
      id,
      name: str(res.name, id),
      version: str(res.version),
      author: str(res.author),
      description: str(res.description),
      categories: (res.categories ?? []).map((c) => ({
        id: str(c.id),
        name: str(c.name),
        description: str(c.description)
      })),
      templates: (res.templates ?? []).map((t) => ({
        id: str(t.id),
        name: str(t.name, str(t.id)),
        description: str(t.description),
        category: t.category ? String(t.category) : undefined
      })),
      enabled: isBuiltinEnabled('resources', id),
      error: null
    });
  }

  if (plug) {
    const id = str(plug.id, 'dark-mode');
    if (!plug.main) {
      // 与主进程 scanExtensions() 的处理保持一致：坏 manifest 进 errors，不静默吞掉
      errors.push(`内置插件 ${id}: 缺少 main 字段（入口 JS）`);
    } else {
      plugins.push({
        id,
        name: str(plug.name, id),
        version: str(plug.version),
        author: str(plug.author),
        description: str(plug.description),
        enabled: isBuiltinEnabled('plugins', id),
        error: null,
        // 只回传裁剪能力要用的两项（与主进程 IPC 的口径一致）
        manifest: {
          apiVersion: plug.apiVersion === undefined ? undefined : String(plug.apiVersion),
          permissions: Array.isArray(plug.permissions) ? plug.permissions.map((x) => String(x)) : undefined
        }
      });
    }
  }

  return { plugins, resources, errors };
}

/**
 * `ext:read-template` 的网页版。
 *
 * 返回的树是**缓存里的同一份对象** —— 调用方（sceneStore.insertTemplate）会自己
 * deepClone + 全树换 id，所以这里不必每次重新 parse（14 个模板里最大的 16KB，
 * 每次插入都 parse 一次纯属浪费）。
 */
export function builtinTemplate(
  resourceId: string,
  templateId: string
): { ok: boolean; template?: unknown; error?: string } {
  const res = resourceManifest();
  const id = str(res?.id, 'showcase-templates');
  if (!res || resourceId !== id) return { ok: false, error: '资源包不存在' };
  if (!isBuiltinEnabled('resources', id)) return { ok: false, error: '资源包已禁用' };

  const tpl = (res.templates ?? []).find((t) => str(t.id) === templateId);
  if (!tpl) return { ok: false, error: '模板不存在' };
  const file = str(tpl.file);
  if (!file) return { ok: false, error: 'manifest 里这条模板没有 file 字段' };

  const cached = treeCache.get(file);
  if (cached) return { ok: true, template: cached };

  const raw = TEMPLATE_RAW[file];
  if (!raw) return { ok: false, error: '内置模板文件缺失：' + file };

  try {
    const tree = JSON.parse(raw) as { type?: unknown };
    if (!tree || typeof tree.type !== 'string') return { ok: false, error: '模板内容不是有效元素树' };
    treeCache.set(file, tree);
    return { ok: true, template: tree };
  } catch (e) {
    return { ok: false, error: '模板 JSON 解析失败：' + (e as Error).message };
  }
}

/** `plg:get-source` 的网页版：源码以字符串下发，执行路径与桌面端完全相同（lib/pluginHost） */
export function builtinPluginSource(pluginId: string): { ok: boolean; source?: string; error?: string } {
  const plug = pluginManifest();
  const id = str(plug?.id, 'dark-mode');
  if (!plug || pluginId !== id) return { ok: false, error: '插件不存在' };
  if (!plug.main) return { ok: false, error: 'manifest 缺少 main 字段' };
  if (!isBuiltinEnabled('plugins', id)) return { ok: false, error: '插件已禁用' };
  return { ok: true, source: pluginSourceRaw };
}