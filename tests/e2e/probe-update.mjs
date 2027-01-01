import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// BlockCanvas · 更新中心专项探针（v0.4.3）
// 覆盖：进入方式 / 读取源默认折叠 / 三板块与默认展开状态 / 按钮样式统一 / 发行说明与历史版本区块
// 特点：**不依赖网络**（GitHub 拉不到发行版时也能跑），只断言页面结构与样式契约。
// ⚠ 单独成文件而不是塞进 probe-v042：在 probe-v042 那一长串用例之后再切到更新页，
//    这个环境的 GPU 进程会偶发 FATAL（"GPU process isn't usable"）把整轮带崩。
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  ✗ ' + name + '  [' + (extra ?? '') + ']'); }
};

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-update');
  // 上一轮残留的 Electron 可能还锁着临时目录（Windows 会报 EBUSY）——
  // 清不掉就沿用旧目录，别让清理动作把整轮测试打断。
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* 忽略 */ }
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1200);

  // —— 进入更新中心（主进程菜单事件）——
  await win.evaluate(() => window.dispatchEvent(new Event('menu:check-update')));
  await win.waitForSelector('.update-page', { timeout: 8000 });
  await sleep(800);
  ok('进入更新中心（菜单事件 → 独立页面）', (await win.locator('.update-page').count()) === 1);
  // 版本号来自异步检测结果：先轮询等它落定（离线时也会回填本地版本）
  let ver = '';
  for (let i = 0; i < 20; i++) {
    ver = ((await win.locator('.update-current-ver').first().innerText().catch(() => '')) || '').trim();
    if (/^\d+\.\d+/.test(ver)) break;
    await sleep(300);
  }
  ok('显示当前版本号', /^\d+\.\d+/.test(ver), ver);

  // —— 读取源 / 下载源默认折叠 ——
  ok('读取源 / 下载源默认折叠（用户默认看不到）',
    (await win.locator('.update-mirror-tip').count()) === 0,
    `mirror-tip=${await win.locator('.update-mirror-tip').count()}`);
  await win.locator('.update-detail-toggle').first().click();
  await sleep(350);
  const detailText = (await win.locator('.update-mirror-tip').first().innerText().catch(() => '')) || '';
  ok('点「检测详情」才展开，且写明读取源 / 下载源',
    (await win.locator('.update-mirror-tip').count()) === 1 && detailText.includes('读取源') && detailText.includes('下载源'),
    detailText.slice(0, 40).replace(/\n/g, ' '));
  await win.locator('.update-detail-toggle').first().click();
  await sleep(300);
  ok('再点一次可以收起来', (await win.locator('.update-mirror-tip').count()) === 0);

  // —— 三个板块与默认展开状态 ——
  // 注意：只有检测成功（网络可达）才会渲染三板块；离线时这一组自动跳过。
  const secTitles = await win.locator('.update-sec-name').allTextContents();
  if (secTitles.length === 0) {
    console.log('  · 本轮未连上发行版（离线），跳过三板块断言');
  } else {
    const joined = secTitles.join(' | ');
    ok('三个板块：可更新 / 可选择更新（重装）/ 历史版本',
      joined.includes('可更新') && joined.includes('可选择更新') && joined.includes('历史版本'), joined);
    const states = await win.locator('.update-sec').evaluateAll((els) =>
      els.map((el) => ({
        text: (el.querySelector('.update-sec-name')?.textContent || '').replace(/\s+/g, ''),
        // v0.4.5：▾/▸ 字形换成 SVG 图标 → 用 path 的 d 判断方向
        // chevronDown: m5.5 9 6.5 6.5L18.5 9  /  chevronRight: m9 5.5 6.5 6.5L9 18.5
        caret: (el.querySelector('.update-sec-caret svg path')?.getAttribute('d') || ''),
        cursor: getComputedStyle(el).cursor,
        count: (el.querySelector('.update-sec-count')?.textContent || '').replace(/\s+/g, ''),
        // 数量角标是否在整行的右端（而不是紧贴标题）
        countAtRight: (() => {
          const c = el.querySelector('.update-sec-count');
          if (!c) return false;
          return el.getBoundingClientRect().right - c.getBoundingClientRect().right < 20;
        })()
      })));
    const find = (kw) => states.find((s) => s.text.includes(kw));
    const isDown = (s) => /^m5\.5 9/.test(s?.caret || '');
    const isRight = (s) => /^m9 5\.5/.test(s?.caret || '');
    ok('「可更新」默认展开（chevronDown）', isDown(find('可更新')), JSON.stringify(find('可更新')));
    ok('「可选择更新」默认折叠（chevronRight）', isRight(find('可选择更新')), JSON.stringify(find('可选择更新')));
    ok('「历史版本」默认折叠（chevronRight）', isRight(find('历史版本')), JSON.stringify(find('历史版本')));
    ok('板块标题是手型光标（不是文字光标）', states.every((s) => s.cursor === 'pointer'), JSON.stringify(states.map((s) => s.cursor)));
    ok('数量角标钉在标题行最右端',
      states.every((s) => s.countAtRight && /^\d+$/.test(s.count)),
      JSON.stringify(states.map((s) => `${s.text}=${s.count}@${s.countAtRight}`)));
    ok('旧版那两句冗余小字已删除（"仅作信息展示" / "都可以更新（含重新安装"）',
      !joined.includes('仅作信息展示') && !joined.includes('含重新安装'), joined.slice(0, 60));

    // 展开历史版本 → 每条都有「发行说明」+「下载 zip」
    const histTitle = win.locator('.update-sec', { hasText: '历史版本' }).first();
    if (await histTitle.count()) {
      await histTitle.click();
      await sleep(400);
      const rows = await win.locator('.update-history-row').count();
      if (rows > 0) {
        const acts = await win.locator('.update-history-row').first().locator('button').allTextContents();
        const joined2 = acts.join(' | ');
        ok('历史版本每条都有「发行说明」与「下载 zip」',
          joined2.includes('发行说明') && joined2.includes('下载 zip'), joined2);
        ok('历史版本默认只显示 5 条（其余靠查看更多）', rows <= 5, String(rows));
        const moreTxt = (await win.locator('.update-more-btn').first().innerText().catch(() => '')) || '';
        const hasMore = await win.locator('.update-more-btn').count();
        if (hasMore) {
          await win.locator('.update-more-btn').first().click();
          await sleep(400);
          const rows2 = await win.locator('.update-history-row').count();
          ok('点「查看更多」能放出更多历史版本', rows2 > rows, `${rows} → ${rows2}`);
        } else {
          ok('没有更多历史版本时不显示「查看更多」', true, '（历史总数 ≤ 5）');
        }

        // —— v0.4.4 关键回归：「下载 zip」不得弹全屏遮罩、进度贴卡片下方 ——
        // v0.4.4 起下载是**主进程后台任务**，渲染层只订阅 `task:changed`（不再有 update:progress）。
        // 这里：① 把 update:download-asset 换成"立刻返回 taskId"的桩（不真下载）；
        //      ② 从主进程广播一条 running 任务，复现真实链路；③ 断言页面行为。
        const firstRow = win.locator('.update-history-row').first();
        const firstTag = ((await firstRow.locator('.update-history-ver').innerText().catch(() => '')) || '').trim();
        await app.evaluate(({ ipcMain }) => {
          ipcMain.removeHandler('update:download-asset');
          ipcMain.handle('update:download-asset', async () => ({ ok: true, taskId: 'probe-dl' }));
        });
        await firstRow.locator('button', { hasText: '下载 zip' }).click();
        await sleep(250);
        await app.evaluate(({ BrowserWindow }, tag) => {
          const w = BrowserWindow.getAllWindows()[0];
          const now = new Date().toISOString();
          if (!w) return;
          w.webContents.send('task:changed', [{
            id: 'probe-dl', kind: 'download', title: '下载 ' + tag + ' 的 zip',
            detail: '正在通过 gh-proxy 镜像下载… 1.2 / 4.8 MB',
            url: 'https://example.invalid/x.zip', fileName: 'x.zip', dest: 'C:\\tmp\\x.zip',
            status: 'running', received: 1258291, total: 5033164, pct: 42,
            tag, createdAt: now, updatedAt: now
          }]);
        }, firstTag);
        await sleep(450);
        ok('下载 zip 期间**不弹**全屏更新遮罩（编辑器不被锁）',
          (await win.locator('.bc-update-blocker').count()) === 0,
          `blocker=${await win.locator('.bc-update-blocker').count()}`);
        const strip = firstRow.locator('.update-dl-strip');
        ok('下载进度显示在版本卡片下方', (await strip.count()) === 1, `count=${await strip.count()}`);
        const stripTxt = ((await strip.first().innerText().catch(() => '')) || '').replace(/\n/g, ' ');
        ok('进度条带百分比与阶段文案', stripTxt.includes('42%') && stripTxt.includes('1.2 / 4.8'), stripTxt.slice(0, 60));
        const widths = await win.evaluate(() => {
          const s = document.querySelector('.update-history-row .update-dl-strip');
          const r = document.querySelector('.update-history-row');
          return s && r ? { s: Math.round(s.getBoundingClientRect().width), r: Math.round(r.getBoundingClientRect().width) } : null;
        });
        ok('进度条横跨整行（不是挤在右侧按钮旁边）',
          !!widths && widths.s > widths.r * 0.8, JSON.stringify(widths));
      } else {
        console.log('  · 历史版本为空，跳过其内部断言');
      }
    }
  }

  // —— 按钮样式统一（这一轮的产品要求：任何页面都不该出现系统默认按钮）——
  const btns = await win.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { display: cs.display, radius: cs.borderRadius, padL: cs.paddingLeft, bg: cs.backgroundColor, border: cs.borderTopWidth };
    };
    return { primary: pick('.update-head-card .btn-primary'), mini: pick('.btn-mini'), fluent: pick('.fluent-back-btn'), detail: pick('.update-detail-toggle') };
  });
  const styled = (b) => !!b && (b.display === 'flex' || b.display === 'inline-flex') && parseFloat(b.radius) > 0 && parseFloat(b.padL) > 0;
  ok('「重新检测」按钮有真实样式（`.btn-primary` 以前只在工具栏作用域定义过）', styled(btns.primary), JSON.stringify(btns.primary));
  ok('「检测详情」按钮也有真实样式（以前是浏览器默认方灰框，文字还会溢出）', styled(btns.detail), JSON.stringify(btns.detail));
  if (btns.mini) ok('`.btn-mini` 也是同一套语言', styled(btns.mini), JSON.stringify(btns.mini));

  // —— 返回编辑器 ——
  await win.locator('.fluent-back-btn').first().click();
  await sleep(600);
  ok('返回编辑器正常', (await win.locator('.update-page').count()) === 0 && (await win.locator('.workspace').count()) === 1);

  // ============ v0.4.4 新增：工具栏「任务」按钮（「⋯更多」左边）============
  // 任务按钮在**编辑器视图**的工具栏里，所以放在"返回编辑器"之后断言。
  // 上面那条假任务此刻仍留在渲染层 store 里，正好用它验证按钮的展示与操作。
  ok('工具栏出现常驻「任务」按钮', (await win.locator('.toolbar .tb-task-btn').count()) === 1,
    `count=${await win.locator('.toolbar .tb-task-btn').count()}`);
  const order = await win.evaluate(() => {
    const right = document.querySelector('.toolbar .tb-right');
    if (!right) return null;
    const kids = Array.from(right.children).map((c) => String(c.className));
    return {
      ti: kids.findIndex((c) => c.includes('tb-task-wrap')),
      mi: kids.findIndex((c) => c.includes('tb-more-wrap'))
    };
  });
  ok('任务按钮排在「⋯更多」的左边', !!order && order.ti >= 0 && (order.mi < 0 || order.ti < order.mi), JSON.stringify(order));
  const taskTitle = ((await win.locator('.toolbar .tb-task-btn').getAttribute('title', { timeout: 3000 }).catch(() => '')) || '');
  ok('鼠标浮上去的提示里写明当前任务', taskTitle.includes('下载'), taskTitle.slice(0, 70));
  const ringTxt = ((await win.locator('.toolbar .tb-task-ring-in').innerText().catch(() => '')) || '').trim();
  ok('任务按钮上直接显示环形进度百分比', ringTxt === '42', `ring=${ringTxt}`);

  // 真实 hover（React 的 onMouseEnter 走事件委托，直接派发 mouseenter 唤不出来）
  await win.locator('.toolbar .tb-task-btn').hover();
  await sleep(500);
  ok('悬浮唤出任务浮层', (await win.locator('.tb-task-pop').count()) === 1);
  const rowTxt = ((await win.locator('.tb-task-pop').first().innerText().catch(() => '')) || '').replace(/\n/g, ' ');
  ok('任务浮层列出该任务与进度', rowTxt.includes('1.2 / 4.8') || rowTxt.includes('42%'), rowTxt.slice(0, 90));
  ok('任务浮层给出「停止」与「取消」动作', rowTxt.includes('停止') && rowTxt.includes('取消'), rowTxt.slice(0, 110));

  // 清场：撤掉假任务
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) w.webContents.send('task:changed', []);
  });
  await sleep(300);
  // v0.4.5 起：**没有任务时「任务」按钮整体隐藏**（工具栏不留一个永远空着的入口），
  // 所以这里断言"环形进度消失 + 按钮消失"，而不是"按钮还在但回到空闲态"。
  const idle = await win.evaluate(() => ({
    ring: document.querySelectorAll('.toolbar .tb-task-ring').length,
    btn: document.querySelectorAll('.toolbar .tb-task-btn').length
  }));
  ok('任务清空后按钮整体隐藏（不再留一个空入口 / 环形进度）',
    idle.ring === 0 && idle.btn === 0, JSON.stringify(idle));

  ok('无 console 错误', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\n===== 更新中心探针：${pass} 通过 / ${fail} 失败 =====`);
  await app.close();
  if (fail > 0) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e); process.exit(1); });
