// BlockCanvas · 本地图片 / favicon → 界面里能直接加载的地址（v0.4.7 第 20 批）
//
// 为什么单开一个文件，而不是在用的地方各写一遍：
//   `bc-img://file/` 这个协议前缀在本项目里已经出现三处（canvas/mediaSrc.ts、
//   lib/preloadHomeBg.ts、素材缩略图）。每处各写一遍的下场是可预见的：以后改协议、
//   或者补一个边界（UNC 路径 / `file://` 前缀 / 大小写盘符），只会改到其中一处，
//   其余地方静默坏掉，而且"只有某些图片不显示"这种问题极难定位。
//   所以第 20 批把最小可复用的那一段收敛到这里，新代码只调它。
//
// 规则（与 mediaSrc.ts 保持一致）：
//   · 网络地址 / data: / blob: / 已是我们自己的协议 → 原样；
//   · 本机绝对路径（`D:\pics\a.ico` / `/home/a.ico` / UNC）→ `bc-img://file/<正斜杠化的 encodeURIComponent>`。
// ⚠ 相对路径不在本函数的职责内（要按"当前工程目录"解析，那是 mediaSrc.toRenderableSrc 的事）；
//   页面 favicon 存的就是绝对路径或 URL，所以这里不需要猜目录。

export function bcImgRef(raw: string): string {
  const t = String(raw ?? '').trim();
  if (!t) return '';
  // 已经能直接加载的写法：网络 / 内联 / 已有协议
  if (/^(https?:|data:|blob:|bc-img:)/i.test(t)) return t;
  // 带别的协议头（file:// 之外）原样交给浏览器
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !/^file:\/\//i.test(t)) return t;
  // file:// → 剥掉协议头再走我们自己的通道（主进程按路径读文件，不受同源限制）
  const p = t.replace(/^file:\/\/\/?/i, '');
  return 'bc-img://file/' + encodeURIComponent(p.replace(/\\/g, '/'));
}