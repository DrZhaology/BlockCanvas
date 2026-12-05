// Web 单文件产物：保持 dist-web/index.html 为**规范路径**，另外再拷一份带版本号的文件名。
//
// 为什么需要这一步：
//   · `probe-web` 与发行说明都按 `dist-web/index.html` 找文件 —— 它必须是稳定入口；
//   · 但交付给用户时，光秃秃一个 index.html 放进下载目录，过两天就分不清是哪个版本
//     （之前手工改名成 BlockCanvas-0.4.6.html，结果探针直接找不到文件、判定"没构建"）。
//   两个都要，所以构建后自动复制一份带版本号的。
//
// ⚠ v0.4.7 第 6 批留下的教训：**不要在这个脚本里对产物做字符串手术**。
//   单文件产物把整个 JS 内联在 head 里，而这段 JS 自己就带着
//   `` `</script>\n</head>\n<body>` `` 这类字符串（那是导出 HTML 的代码）。
//   于是 `indexOf('</head>')` / `/<title>[\s\S]*?<\/title>/` 会咬到 JS 内部，
//   把 ~330KB 脚本切掉 —— 页面白屏、控制台只有 `Unexpected end of input`。
//   所以：SEO 的 <title>/<meta>/JSON-LD 全部写在 `src/renderer/index.html` 里（静态），
//   版本号由运行时的 `document.title` 补上；这里只负责**改名与清理**。
//
// 用法：node tools/name-web-build.mjs（由 package.json 的 build:web 自动调用）
import { readFileSync, writeFileSync, statSync, readdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const SRC = resolve(ROOT, 'dist-web/index.html');
const ver = JSON.parse(readFileSync(resolve(ROOT, 'version.json'), 'utf8').replace(/^\uFEFF/, '')).version || '0.0.0';
const DEST = resolve(ROOT, `dist-web/BlockCanvas-${ver}.html`);

const html = readFileSync(SRC);
writeFileSync(DEST, html);

// 清掉其它版本的旧副本，免得下载目录里堆一串 BlockCanvas-0.4.x.html
for (const f of readdirSync(resolve(ROOT, 'dist-web'))) {
  if (/^BlockCanvas-.*\.html$/i.test(f) && resolve(ROOT, 'dist-web', f) !== DEST) {
    try { unlinkSync(resolve(ROOT, 'dist-web', f)); } catch { /* 占用就留着 */ }
  }
}

const kb = Math.round(statSync(DEST).size / 1024);
console.log(`dist-web/index.html  →  dist-web/BlockCanvas-${ver}.html（${kb} KB）`);