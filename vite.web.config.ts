import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

// BlockCanvas · Web 版构建配置（v0.4.6 / R6-13）
//
// 目的：产出**一个 .html 文件**，双击就能用（file:// 也行），放到静态托管也能用。
// 同一份渲染层源码，两份构建产物：
//   · electron.vite.config.ts  → 桌面版（out/renderer，走 preload 注入的 window.bc）
//   · 本文件                    → Web 版（dist-web/index.html，走 adapter/browser.ts）
//
// 关键点：
//   1. `base: './'` —— 相对路径，`file://` 下也能找到资源（绝对路径会失效）；
//   2. `viteSingleFile()` 把 JS/CSS 全内联，产物只有 index.html 一个文件；
//   3. 版本号用 define 编译进来（浏览器里没有 package.json 可读）；
//   4. 不加载 Electron 专属资源（logo png 之类会被 webpack 当资源 → 内联成 data URI，
//      singlefile 会自动处理，体积换可移植性，值得）。

const ver = JSON.parse(
  readFileSync(resolve(__dirname, 'version.json'), 'utf-8').replace(/^\uFEFF/, '')
) as { version?: string; stage?: string };

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  define: {
    __BC_VERSION__: JSON.stringify(String(ver.version ?? '0.0.0')),
    __BC_STAGE__: JSON.stringify(String(ver.stage ?? ''))
  },
  resolve: {
    alias: {
      /**
       * v0.4.7 第 16 批④：三份文档从**单文件网页产物**里彻底删掉，改由 jsDelivr 运行时读。
       *
       * 用户："这三份文档都特别大，直接把它们从单文件的 HTML 中删除，不要再加入了，
       * 直接通过 CDN 来读；如果超时了很久、读不到，那么就直接放弃，显示无法查看。"
       * 做法：桌面端继续 `?raw` 内联（打包版断网也能看），网页构建把 `@lib/docBundled`
       * 换成 `docBundled.web.ts`（三个空串）。
       * ⚠ 这一条必须排在 `@lib` 之前：alias 是按前缀匹配的，`@lib` 先命中就换不掉了。
       */
      '@lib/docBundled': resolve(__dirname, 'src/renderer/lib/docBundled.web.ts'),
      /**
       * v0.4.7 第 16 批⑧：桌面端的本地字体 @font-face 换成空模块。
       *
       * 为什么必须换：网页版是单文件产物（下面 assetsInlineLimit 100MB），只要某个
       * CSS 里出现 url(./xxx.woff2)，那 6.5MB 字体就会被 base64 内联进 index.html
       * （实测未截掉时产物 2.5MB → 10.8MB）。用户口径是「网页端通过 jsDelivr 连字体
       * 文件，不要内嵌」——所以这里把 lib/fontFaces.desktop 整个截掉，网页版改由
       * lib/fonts.ts 在运行时插 CDN <link>。
       *
       * ⚠ 必须排在 `@renderer` **之前**（alias 是前缀匹配、先命中先赢）；写成相对路径
       * './lib/...' 也匹配不到，所以 main.tsx 里用的是 '@renderer/lib/fontFaces.desktop'。
       */
      '@renderer/lib/fontFaces.desktop': resolve(__dirname, 'src/renderer/lib/fontFaces.web.ts'),
      '@renderer': resolve(__dirname, 'src/renderer'),
      '@comp': resolve(__dirname, 'src/renderer/components'),
      '@store': resolve(__dirname, 'src/renderer/store'),
      '@lib': resolve(__dirname, 'src/renderer/lib'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  plugins: [
    react(),
    viteSingleFile({
      removeViteModuleLoader: true,
      // 我们的产物本来就只有 JS + CSS 两个 chunk，inline 起来约 2.7MB
      useRecommendedBuildConfig: true
    })
  ],
  build: {
    outDir: resolve(__dirname, 'dist-web'),
    emptyOutDir: true,
    // 单文件模式下不要 code split（额外 chunk 会让"只有一个文件"失效）
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024 * 1024,
    rollupOptions: {
      output: {
        manualChunks: undefined,
        inlineDynamicImports: true
      }
    },
    target: 'chrome110'
  }
});
