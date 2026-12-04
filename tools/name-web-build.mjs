// Web 单文件产物：保持 dist-web/index.html 为**规范路径**，另外再拷一份带版本号的文件名。
//
// 为什么需要这一步：
//   · `probe-web` 与发行说明都按 `dist-web/index.html` 找文件 —— 它必须是稳定入口；
//   · 但交付给用户时，光秃秃一个 index.html 放进下载目录，过两天就分不清是哪个版本
//     （之前手工改名成 BlockCanvas-0.4.6.html，结果探针直接找不到文件、判定"没构建"）。
//   两个都要，所以构建后自动复制一份带版本号的。
//
// 用法：node tools/name-web-build.mjs（由 package.json 的 build:web 自动调用）
import { readFileSync, writeFileSync, statSync, readdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const SRC = resolve(ROOT, 'dist-web/index.html');
const ver = JSON.parse(readFileSync(resolve(ROOT, 'version.json'), 'utf8')).version || '0.0.0';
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
