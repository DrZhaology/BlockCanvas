/**
 * BlockCanvas · 网页版字体外链加载（v0.4.7 第 16 批⑧）
 *
 * 用户口径：「网页端通过 jsDelivr 去连接这些字体文件，不要内嵌」。
 * 桌面端**什么都不做**：本地 @font-face 已经由 lib/fontFaces.desktop.css 打进
 * 产物（离线可用、首帧不等网络）。
 *
 * 为什么每个字重各挂一条 <link> 而不是一条 index.css：
 * @fontsource 的 index.css 会把 100~900 全部字重都列出来（CJK 每档 102 个
 * unicode-range 子集），浏览器虽然只下用到的子集，但 CSS 本身膨胀十几倍；
 * 界面只用到 400/500/700，Serif 只用 400/700。
 *
 * 为什么版本号写死：@latest 会让同一个产物在不同时间拿到不同字体版本，
 * 汉字宽度一改，界面度量就漂了。版本号必须跟 package.json 里装进来的
 * devDependency 一致（下面 CDN_FONT_URLS 就是唯一真源）。
 */

/** 与 package.json 的 devDependencies 对齐；改依赖版本时这里一起改。 */
export const FONT_PKG_VERSION = {
  sans: '5.3.2', // @fontsource/noto-sans-sc
  serif: '5.3.2', // @fontsource/noto-serif-sc
  mono: '5.3.1' // @fontsource/noto-sans-mono
} as const;

const CDN_BASE = 'https://cdn.jsdelivr.net/npm';

/**
 * 网页版要拉的字重清单。
 * 顺序无关紧要：各文件的 unicode-range 互不重叠，浏览器只挑命中的子集下载。
 */
export const CDN_FONT_URLS: readonly string[] = [
  `@fontsource/noto-sans-sc@${FONT_PKG_VERSION.sans}/400.css`,
  `@fontsource/noto-sans-sc@${FONT_PKG_VERSION.sans}/500.css`,
  `@fontsource/noto-sans-sc@${FONT_PKG_VERSION.sans}/700.css`,
  `@fontsource/noto-serif-sc@${FONT_PKG_VERSION.serif}/400.css`,
  `@fontsource/noto-serif-sc@${FONT_PKG_VERSION.serif}/700.css`,
  `@fontsource/noto-sans-mono@${FONT_PKG_VERSION.mono}/400.css`,
  `@fontsource/noto-sans-mono@${FONT_PKG_VERSION.mono}/700.css`
];

/** 网页宿主：adapter/browser.ts 给 <html> 打的标记；桌面端没有这个属性。 */
export function isBrowserHost(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-bc-host') === 'browser'
  );
}

/**
 * 网页版挂字体外链。桌面端直接返回 —— 桌面端由打包进产物的 @font-face 负责，
 * 再挂 CDN 就是重复下载 6MB。
 *
 * 必须在 installHost() 之后调用：data-bc-host 是 adapter 写上去的，
 * 早于它调用会误判成桌面端、网页版就永远没有字体。
 */
export function installWebFonts(): void {
  if (!isBrowserHost() || typeof document === 'undefined') return;
  for (const path of CDN_FONT_URLS) {
    // 幂等：HMR / 重复调用不重复插（同一份 CSS 会被浏览器缓存，但 DOM 会脏）
    if (document.querySelector(`link[data-bc-font="${path}"]`)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `${CDN_BASE}/${path}`;
    link.setAttribute('data-bc-font', path);
    document.head.appendChild(link);
  }
}
