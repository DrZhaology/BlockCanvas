import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 20 批：所有探针子进程一律"不抢焦点 + 不进任务栏 + 留在屏幕外"。
// 以前是每个探针自己设 BC_NO_FOCUS，漏一个就会在用户屏幕上弹一个窗口。
process.env['BC_NO_FOCUS'] = '1';
// BlockCanvas · 探针批量运行器（v0.4.5 第 11 批）
//
// 背景：`pnpm test:probe` 以前是几十个 `node xxx.mjs && node yyy.mjs && …` 串起来的。
// 两个问题：
//   1. **一个失败就全停** —— 后面几十个探针根本没跑，等于"只测了前三分之一"；
//   2. **Windows 上偶发 exit 2** —— 上一条 Electron 刚退出、临时目录还被锁着，
//      下一条启动时偶发失败（单跑必过、串跑偶发红），看起来像产品坏了，其实是环境问题。
//
// 这个运行器：
//   · 逐个跑，**全部跑完**再汇总（不再中途放弃）；
//   · 非 0 退出**重试一次**，重试通过标成 `PASS*`（诚实标注"重试过"，不是静默吞掉）；
//   · 两次都失败才算 FAIL，并打印该探针最后几行输出；
//   · 末尾给一张汇总表 + 总耗时，失败时退出码 1。
//
// 用法：
//   node tests/e2e/run-probes.mjs              # 跑全部
//   node tests/e2e/run-probes.mjs batch8       # 只跑名字里含 batch8 的
//   node tests/e2e/run-probes.mjs --no-retry   # 关闭重试（排查真问题时用）

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

/** 探针清单：顺序有意义（从"最快能看出整体崩没崩"的排到专项） */
const PROBES = [
  'probe-quiet-window',
  'probe-home',
  'probe-home-media',
  'probe-inspector',
  'probe-css-cards',
  'probe-table',
  'probe-table-settings',
  'probe-help',
  'probe-v042',
  'probe-template-style',
  'probe-text-edit',
  'probe-alt-interact',
  'probe-prop-search',
  'probe-undo-granular',
  'probe-delete-guard',
  'probe-paths',
  'probe-storage',
  'probe-projectfile',
  'probe-update',
  'probe-uiaudit',
  'probe-icons',
  'probe-v045b-cards',
  'probe-v045-tokens',
  'probe-v045-position',
  'probe-v045-home',
  'probe-v045-props',
  'probe-v045-assets',
  'probe-v045-external',
  'probe-v045-salvage',
  'probe-v045-updaterlog',
  'probe-v045-media',
  'probe-v045-mediacard',
  'probe-v045-gallery',
  'probe-v045-updateguard',
  'probe-v045-theme',
  'probe-v045-perf',
  'probe-v045-extdir',
  'probe-v045-media2',
  'probe-v045-batch5',
  'probe-v045-undo2',
  'probe-v045-badvideo',
  'probe-v045-downscale',
  'probe-v045-fixed-side',
  'probe-v045-batch8',
  'probe-v045-perf-anim',
  'probe-v045-docmark',
  'probe-v045-snapshot-ui',
  'probe-v045-thumbs',
  'probe-v045-ghostcard',
  'probe-v045-batch16',
  'probe-v045-batch16b',
  'probe-input-focus',
  // v0.4.6 新增：结构重构（R6-1/2/6）+ 三个功能修复（R6-16/17/18）
  'probe-arch',
  'probe-fixed-airwall',
  'probe-sticky',
  'probe-codec',
  'probe-plugin-perms',
  'probe-shell-narrow',
  // v0.4.6 外壳方向翻转：六档宽度扫描（360/500/700/898/902/1280），
  // 每档断言"不横向溢出 / 画布不塌 / 网格形态正确" —— 这是"C 加宽屏功能别再崩窄屏"的网
  'probe-shell-widths',
  // v0.4.6 竖屏输入可用性：属性面板数值框 / 画布元素 / 浮层是否盖住输入
  'probe-portrait-input',
  // v0.4.6 竖屏画布手势：长按选中 / 长按加选 / 单指平移 / 双指缩放 / 空白滑动不选中
  'probe-touch-canvas',
  // v0.4.6 竖屏底部两条操作栏：折叠单行 / 长按上滑展开 / 下滑折叠 / 入口菜单层级
  'probe-portrait-bars',
  // v0.4.6 关闭标签的保存确认（保存并关闭 / 不保存 / 取消）
  'probe-tab-close-guard',
  // v0.4.6 会话缩略图保真度：iframe 里必须有"有底色/边框且有尺寸"的 div，
  // 且设计变量（scene.tokens）要解析出来（曾经因为只传 root，缩略图里只剩文字）
  'probe-session-thumb',
  // v0.4.6 第 47 批：属性卡片进退场动画 + 样式统一 + 整体的关系选择器机制
  'probe-prop-card-anim',
  // v0.4.6 第 47 批：定位助手在 relative / sticky 下偏移量必须看得见
  'probe-pos-helper',
  // 图片插入链路：空图有盒子但不锁比例 / 有图按真实比例 / 只写 border-width 也看得见
  'probe-img-border',
  // 属性卡片「删不掉」：断点层（tablet/mobile）残留 + border 长写残留
  'probe-prop-delete',
  // v0.4.6 Web 版（R6-12/13/14）：需要先 `pnpm build:web` 产出 dist-web/index.html
  'probe-web',
  // v0.4.6 R6-3：CSS 域约束（主域登记 / 前缀归位 / 重复不超基线）
  'probe-css-domains',
  'probe-ui-overflow',
  // v0.4.7 第 4 批：多页工程 —— 页栏（切页 / 改名 / 增删 / 撤销）+ 存读往返 + 多页导出
  'probe-v047-pages',
  'probe-v047-export',
  // v0.4.7 第 7 批：整站备份 .bcbak（默认不带快照 / 可选全量 / 三种冲突策略 / 未知目录不丢）
  'probe-v047-backup',
  // v0.4.7 第 8 批：素材库改版（两段 / 无限滚动 / 右键预览与删除 / 设置里的管理器）+ 标签单多页标识
  'probe-v047-assets',
  // v0.4.7 第 12 批：标签长按拖动排序 / 动作按钮让位 / 页标签分裂入场 / 返回不闪
  'probe-v047-tabdrag',
  // v0.4.7 第 13 批：UI 规范（toast 居中 / 统一多选 / 预览返回 / 阈值字段 / 右键菜单跟鼠标）
  'probe-v047-ui13',
  // v0.4.7 第 16 批：元素面板两套布局几何（底部竖页签 + 常驻操作条 / 左侧横页签 + 不溢出的多选条）
  'probe-v047-panel16',
  // v0.4.7 第 16 批：统一三套字体（界面 Sans / 文档 Serif / 代码 Mono / 画布回落系统字体）
  'probe-v047-fonts',
  // v0.4.7 第 13 批：全量右键菜单审计（跟鼠标 / 不溢出 / 有进出场 / 挂 body）
  'probe-v047-ctx13',
  // v0.4.7 第 13 批：文件关联（便携版自己写 HKCU；测完还原用户原有设置）
  'probe-v047-assoc',
  // v0.4.7 第 17 批：手机端适配契约（页栏开关 / 三板块按钮位置 / 素材三列 / 模板单列 /
  // 会话页当前页焦点 + 新建页动画 / 返回首页）
  'probe-v047-pt17',
  // v0.4.7 第 18 批：网站结构（页面/素材目录结构 + a 标签相对链接 + 导出文件夹 + 覆盖清理）
  'probe-v047-site',
  // v0.4.7 第 20 批：网站结构升级成**全屏文件管理器页**（.sitex-*）—— 顶栏/地址栏/新建菜单/
  // 双击改名与进入/剪切粘贴/撤销还原/列宽拖动/预览 iframe/代办菜单/键盘与画布隔离
  'probe-v047-sitex',
  // v0.4.7 第 19 批：性能（选中框只许动 outline/opacity，不许动 filter）+ 元素讲解卡 500ms/不瞬移
  'probe-perf-select',
  'probe-elem-tip',
  // v0.4.7 第 21 批：素材/会话/壁纸跨端跨机可迁移（桌面↔网页、换机、.bcbak 往返）。
  // ⚠ 依赖 dist-web/index.html：改过网页适配层后先 `pnpm build:web` 再跑这一条。
  'probe-v047-portability',
  // v0.4.8：横屏 + 触摸（布局轴 / 首选输入轴 / "有没有手指"轴彻底分开，
  // 手指手势在 1280px 宽窗下也生效，鼠标语义一条不动）
  'probe-v047-touch-landscape',
  'probe-v047-touch-resize',
  'probe-v047-freeplace',
  'probe-v047-embed',
  // v0.4.7 第 7 轮：HTML 逆向导入（原探针 + 根相对路径/原页面样式基线回归）
  'probe-v047-import',
  'probe-v047-import-url',
  // v0.4.7 第 23 批：多页预览（只读导出目录 + 本机静态服务器 + 自动端口）
  'probe-v047-multi-preview',
  // v0.4.7 第 23 批收尾：全局素材零复制 / 自愈与冻结 / 缩略图 / 面板顺序 / 选中框行为
  'probe-v047-finish',
  // v0.4.8：多页项目导出二级菜单（选择文件夹→导出 / 切换文件夹全屏弹窗 / 全屏进度 / 干净目录）
  'probe-v048-exportui'
];

const args = process.argv.slice(2);
const noRetry = args.includes('--no-retry');
const filters = args.filter((a) => !a.startsWith('--'));
const selected = filters.length > 0
  ? PROBES.filter((p) => filters.some((f) => p.includes(f)))
  : PROBES;

function runOne(name) {
  return new Promise((done) => {
    const file = resolve(HERE, `${name}.mjs`);
    const started = Date.now();
    const child = spawn(process.execPath, [file], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' }
    });
    const out = [];
    const collect = (buf) => {
      const s = buf.toString('utf8');
      out.push(s);
      // 只把该探针自己的 PASS/FAIL 行转发出来，避免刷屏
      for (const line of s.split(/\r?\n/)) {
        if (/^\s*(✓|✗|PASS|FAIL)\b/.test(line) && /✗|FAIL\b/.test(line)) console.log('   ' + line.trim());
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('close', (code) => {
      done({ name, code: code ?? 1, ms: Date.now() - started, output: out.join('') });
    });
  });
}

/** 从输出里抽出"N 通过 / M 失败"这类汇总（没有就留空） */
function summaryOf(output) {
  const m = /(\d+)\s*(?:通过|PASS)[^\d]{0,8}(\d+)\s*(?:失败|FAIL)/i.exec(output);
  if (m) return `${m[1]}/${Number(m[1]) + Number(m[2])}`;
  const m2 = /(\d+)\/(\d+)\s*(?:通过|passed)/i.exec(output);
  if (m2) return `${m2[1]}/${m2[2]}`;
  return '';
}

async function main() {
  console.log(`\n===== 探针批量运行：${selected.length} 个${noRetry ? '（不重试）' : '（失败自动重试一次）'} =====\n`);
  const rows = [];
  const t0 = Date.now();
  for (const name of selected) {
    process.stdout.write(`▸ ${name} … `);
    let r = await runOne(name);
    let retried = false;
    if (r.code !== 0 && !noRetry) {
      // Windows 上偶发"上一条 Electron 刚退出、临时目录还锁着" —— 隔一下再试一次
      await new Promise((res) => setTimeout(res, 1200));
      process.stdout.write('重试 … ');
      r = await runOne(name);
      retried = true;
    }
    const ok = r.code === 0;
    rows.push({ ...r, ok, retried, summary: summaryOf(r.output) });
    console.log(`${ok ? (retried ? 'PASS*' : 'PASS') : 'FAIL'}  ${r.ms}ms${r.summary ? '  ' + r.summary : ''}`);
  }

  const failed = rows.filter((r) => !r.ok);
  const retriedOk = rows.filter((r) => r.ok && r.retried);

  console.log('\n===== 汇总 =====');
  for (const r of rows) {
    const tag = r.ok ? (r.retried ? 'PASS*' : 'PASS ') : 'FAIL ';
    console.log(`${tag} ${r.name.padEnd(28)} ${String(r.summary || '').padEnd(8)} ${r.ms}ms`);
  }
  console.log(`\n共 ${rows.length} 个探针，通过 ${rows.length - failed.length}，失败 ${failed.length}`
    + `${retriedOk.length > 0 ? `（其中 ${retriedOk.length} 个是重试后通过，标 PASS*）` : ''}`
    + `，总耗时 ${Math.round((Date.now() - t0) / 1000)}s`);

  if (failed.length > 0) {
    console.log('\n===== 失败详情（最后 25 行）=====');
    for (const f of failed) {
      console.log(`\n--- ${f.name}（exit ${f.code}）---`);
      const lines = f.output.split(/\r?\n/).filter(Boolean);
      console.log(lines.slice(-25).join('\n'));
    }
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
