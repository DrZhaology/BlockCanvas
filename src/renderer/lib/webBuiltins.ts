// ============================================================================
// BlockCanvas · 网页版内置扩展的宿主拦截（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 目标：网页版也要有自研模板与插件（用户原话「网页版内置自研模板与插件，
// 暂不打算支持第三方插件」），且桌面端一行代码/一行行为都不变。
//
// 为什么是"拦截宿主"而不是改 adapter：
//   整个渲染层只通过 `window.bc` 的三条通道拿扩展（scan / read-template / get-source）。
//   网页版的这三条在 src/adapter/browser.ts 里是空实现，而那份 adapter 是**两端共用**的
//   宿主胶水 —— 在渲染层再包一层，网页端的扩展来源就完全收在渲染层里：
//   桌面端连包装都不会发生（preload 已经注入 window.bc，这里直接返回）。
//
// 时机问题（本文件最不直观的一点）：
//   adapter 是在 main.tsx 里 `installHost()` 时才把 window.bc **赋值**上去的，
//   而模块加载（import 链）发生在它之前。所以不能"装完再替换"，只能先把
//   window.bc 定义成访问器，等 adapter 赋值的一瞬间把宿主装饰好交回去 ——
//   这样 App 第一次 useEffect 里的 scanExtensions 拿到的就已经是带内置扩展的版本。
//   桌面端不满足 `!window.bc` 这个前提（preload 在 document start 就注入完了），
//   于是连访问器都不会定义。
//
// 数据本身（模板 JSON / 插件源码）在 lib/webBuiltinData.ts，
// 用动态 import 拉取：桌面端构建里它只是一个独立的 chunk，永远不会被请求，
// 不会给桌面产物增重。
// ============================================================================

type HostBc = Window['bc'];

/** 构建期的内置扩展数据（动态 import：桌面端永不加载） */
function loadBuiltinData(): Promise<typeof import('./webBuiltinData')> {
  return import('./webBuiltinData');
}

/**
 * 把宿主的三条扩展通道换成"读内置数据"。
 *
 * 就地改（而不是返回一个新对象）：`window.bc` 的引用会被很多模块各拿各的，
 * 换对象容易出现"有些模块还握着旧引用"的幽灵问题。
 */
function decorateHost(bc: HostBc): HostBc {
  bc.scanExtensions = async () => (await loadBuiltinData()).builtinScan();
  bc.readTemplate = async (resourceId, templateId) =>
    (await loadBuiltinData()).builtinTemplate(resourceId, templateId);
  bc.getPluginSource = async (id) => (await loadBuiltinData()).builtinPluginSource(id);
  // 启停：桌面端写 `.disabled` 空文件，网页端写 localStorage（见数据模块）
  bc.setExtensionEnabled = async (kind, id, enabled) =>
    (await loadBuiltinData()).setBuiltinEnabled(kind, id, enabled);
  return bc;
}

let installed = false;

export function installWebBuiltins(): void {
  if (installed || typeof window === 'undefined') return;
  const w = window as unknown as { bc?: HostBc };
  // 桌面端（preload 已注入）→ 什么都不做
  if (w.bc) return;
  installed = true;
  let host: HostBc | undefined;
  try {
    Object.defineProperty(window, 'bc', {
      configurable: true,
      enumerable: true,
      get: () => host,
      set: (v: HostBc) => { host = v ? decorateHost(v) : v; }
    });
  } catch {
    // 极端环境（window.bc 被锁死）→ 放弃内置扩展，界面退化成"网页版没有扩展"，
    // 总比抛异常让整个应用起不来强。
    installed = false;
  }
}

// 模块副作用：import 本文件即完成拦截（webMenu.ts 保证它在 installHost 之前被求值）
installWebBuiltins();