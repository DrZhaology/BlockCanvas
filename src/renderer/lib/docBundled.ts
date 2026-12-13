// ============================================================================
// BlockCanvas · 构建期内联的三份文档（**桌面端专用**）
// ----------------------------------------------------------------------------
// 为什么要单独拆一个文件：v0.4.7 第 16 批用户明确要求
// 「网页版那三份文档特别大，直接把它们从单文件的 HTML 中删除，不要再加入了，
//   只通过 CDN 来读；超时读不到就直接放弃，显示无法查看」。
//
// 于是网页构建（`vite.web.config.ts`）用 `resolve.alias` 把 `./docBundled` 换成
// `docBundled.web.ts`（三个空串）—— 桌面端继续内联（打包版打开就有内容、断网也能看），
// 网页产物里则一行文档正文都没有。**改这三份文档的读取方式时两边都要看。**
// ============================================================================

import README_BUNDLED from '../../../README.md?raw';
import MANUAL_BUNDLED from '../../../docs/使用手册.md?raw';
import HISTORY_BUNDLED from '../../../docs/开发历程.md?raw';

/** key 与 `docSearch.DocKey` 一致（这里不 import 它，避免循环依赖） */
export type BundledDocKey = 'intro' | 'manual' | 'history';

export const BUNDLED_DOCS: Record<BundledDocKey, string> = {
  intro: README_BUNDLED,
  manual: MANUAL_BUNDLED,
  history: HISTORY_BUNDLED
};
