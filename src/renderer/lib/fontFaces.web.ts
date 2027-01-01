/**
 * BlockCanvas · 网页版字体占位模块（v0.4.7 第 16 批⑧）
 *
 * 网页产物是**单个 html 文件**，任何 woff2 都会被内联成全文件十分之一大小的
 * base64（见 vite.web.config.ts 的 assetsInlineLimit）。所以网页构建用
 * resolve.alias 把 '@renderer/lib/fontFaces.desktop' 指到这里 —— 什么都不做，
 * 字体改由 lib/fonts.ts 在运行时插 jsDelivr 的 <link> 拉取。
 */
export {};
