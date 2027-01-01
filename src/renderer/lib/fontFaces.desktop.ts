/**
 * BlockCanvas · 桌面端本地字体（v0.4.7 第 16 批⑧）
 *
 * 这里只有一个副作用：把本地 @font-face 引进来（woff2 由 Vite 复制到
 * out/renderer/assets/）。网页版**不能**走这条路 —— 单文件产物会把 woff2
 * base64 内联进 index.html，用户明确要求网页端走 jsDelivr 外链。
 * 所以 vite.web.config.ts 把这个模块的路径 alias 到 lib/fontFaces.web.ts
 * （空模块），网页产物里就一份字体文件都没有。
 *
 * 为什么 main.tsx 用 '@renderer/lib/fontFaces.desktop' 而不是相对路径：
 * Vite 的 alias 是按 import 说明符前缀匹配的，写成 './lib/...' 匹配不到。
 */
import './fontFaces.desktop.css';
