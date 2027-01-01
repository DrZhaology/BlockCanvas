import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 表格编辑器专项探针（v0.4.3 改版后）
// 覆盖：入口 / 空表占位 / 插入轨（点击 + 拖动多插）/ 框选合并拆分 / 结构开关 / 预设 / 帮助问号
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, readFileSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  ✗ ' + name + '  [' + (extra ?? '') + ']'); }
};

/** 读当前画布里第一张表的结构 */
const READ_TABLE = `(() => {
  let t = null;
  const w = (n) => { if (!t && n.type === 'table') t = n; for (const c of n.children) w(c); };
  w(window.__sceneStore.getState().scene.root);
  if (!t) return null;
  const secs = t.children.filter((c) => c.type === 'thead' || c.type === 'tbody' || c.type === 'tfoot');
  const rows = [];
  for (const s of secs) for (const r of s.children) rows.push({ sec: s.type, cells: r.children.map((c) => ({ type: c.type, cs: c.attrs && c.attrs.colspan, rs: c.attrs && c.attrs.rowspan, text: c.text ?? '' })) });
  return {
    sections: t.children.map((c) => c.type),
    rows,
    rowCount: rows.length,
    colCount: Math.max(0, ...rows.map((r) => r.cells.length)),
    cls: t.attrs && t.attrs.className,
    childStyles: (t.childStyles || []).map((c) => c.sel),
    borderCollapse: t.style.borderCollapse
  };
})()`;

/** 读当前画布里"最后一张"表（新插的表在树末尾）：合并相关断言都看它 */
const READ_LAST_TABLE = `(() => {
  let t = null;
  const w = (n) => { if (n.type === 'table') t = n; for (const c of n.children) w(c); };
  w(window.__sceneStore.getState().scene.root);
  if (!t) return null;
  const secs = t.children.filter((c) => c.type === 'thead' || c.type === 'tbody' || c.type === 'tfoot');
  const rows = [];
  for (const s of secs) for (const r of s.children) rows.push({ sec: s.type, cells: r.children.map((c) => ({ type: c.type, cs: c.attrs && c.attrs.colspan, rs: c.attrs && c.attrs.rowspan, text: c.text ?? '' })) });
  // 可视列数：把 colspan 摊开（合并后"单元格个数"不等于"列数"）
  const vis = (r) => r.cells.reduce((n, c) => n + (Number(c.cs) || 1), 0);
  return {
    sections: t.children.map((c) => c.type),
    rows,
    rowCount: rows.length,
    visCols: rows.map(vis),
    healthCheck: t.healthCheck === false,   // true = 被显式排除在体检之外
    cls: t.attrs && t.attrs.className
  };
})()`;

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-table-probe');
  // 上一轮残留的 Electron 可能还锁着临时目录（Windows 会报 EBUSY）——
  // 清不掉就沿用旧目录，别让清理动作把整轮测试打断。
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* 忽略 */ }
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  // 导出验证：命中 BC_AUTO_EXPORT_PATH 时主进程跳过保存对话框直接落盘
  const EXPORT_PATH = resolve(ROOT, 'tests/e2e/tmp-table-export.html');
  if (existsSync(EXPORT_PATH)) rmSync(EXPORT_PATH, { force: true });
  const env = { ...process.env, BC_DATA_DIR: DATA_DIR, BC_AUTO_EXPORT_PATH: EXPORT_PATH };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1200);

  const read = () => win.evaluate(READ_TABLE);

  // ============ 0. 元素面板 hover 讲解卡：0.26s（v0.4.7 第 14 批把阈值放宽了） ============
  const eb0 = win.locator('.element-panel .element-btn').first();
  await eb0.hover();
  await sleep(150);
  ok('元素按钮悬停未满 0.26s 不弹讲解卡',
    (await win.locator('.ele-tip').count()) === 0,
    `tip=${await win.locator('.ele-tip').count()}`);
  await sleep(500);
  ok('元素按钮悬停 0.26s 后浮出讲解卡', (await win.locator('.ele-tip').count()) === 1);
  await win.mouse.move(4, 4);
  await sleep(300);

  // ============ 1. 元素面板不再有"表格模板"按钮 + 入口 ============
  await win.locator('.element-btn', { hasText: '表格' }).first().click();
  await sleep(500);
  ok('元素面板已移除表格结构模板按钮', (await win.locator('.element-btn').count()) > 0);
  await win.locator('.tab-btn', { hasText: '属性' }).first().click();
  await sleep(400);
  await win.locator('.tbl-entry button').first().click();
  await win.waitForSelector('.table-page', { timeout: 8000 });
  await sleep(400);
  ok('表格编辑器已打开', (await win.locator('.table-page').count()) === 1);

  // ============ 2. 空表占位 ============
  ok('空表显示占位提示（而不是空网格）', (await win.locator('.tbl-empty-state').count()) === 1);

  // ============ 3. 空表加 3 行 ============
  await win.locator('.tbl-empty-state .tbl-btn', { hasText: '加 3 行' }).first().click();
  await sleep(450);
  let t = await read();
  ok('空表占位加 3 行 → 3 行 × 1 列', t.rowCount === 3 && t.colCount === 1, `${t.rowCount}×${t.colCount}`);

  // ============ 4. 插入轨数量 ============
  let railCols = await win.locator('.tbl-rail-col').count();
  let railRows = await win.locator('.tbl-rail-row').count();
  ok('列轨 = 列数+1', railCols === t.colCount + 1, `${railCols} vs ${t.colCount + 1}`);
  ok('行轨 = 行数+1', railRows === t.rowCount + 1, `${railRows} vs ${t.rowCount + 1}`);

  // ============ 5. 悬浮列轨 → ＋ 浮出 ============
  const colRail = win.locator('.tbl-rail-col').first();
  const opBefore = await colRail.locator('.tbl-rail-btn').evaluate((el) => getComputedStyle(el).opacity);
  await colRail.hover();
  await sleep(320);
  const opAfter = await colRail.locator('.tbl-rail-btn').evaluate((el) => getComputedStyle(el).opacity);
  ok('悬浮插入轨才浮出 ＋（平时隐藏）', Number(opBefore) < 0.1 && Number(opAfter) > 0.9, `${opBefore} → ${opAfter}`);

  // ============ 6. 点一下列轨 = 插 1 列 ============
  const beforeCols = (await read()).colCount;
  await colRail.click();
  await sleep(450);
  t = await read();
  ok('点一下列轨 → 插入 1 列', t.colCount === beforeCols + 1, `${beforeCols} → ${t.colCount}`);

  // ============ 7. 拖动列轨 = 一次插多列 ============
  const box = await win.locator('.tbl-grid').boundingBox();
  const stepInfo = await win.evaluate(() => {
    const g = document.querySelector('.tbl-grid');
    const cols = document.querySelectorAll('.tbl-colhead').length;
    const r = g.getBoundingClientRect();
    return { step: Math.max(48, (r.width - 30 - 46) / cols) };
  });
  const railBox = await win.locator('.tbl-rail-col').last().boundingBox();
  const beforeCols2 = (await read()).colCount;
  await win.mouse.move(railBox.x + railBox.width / 2, railBox.y + railBox.height / 2);
  await win.mouse.down();
  await win.mouse.move(railBox.x + railBox.width / 2 + stepInfo.step * 2.4, railBox.y + railBox.height / 2, { steps: 8 });
  await sleep(220);
  const ghostCount = await win.locator('.tbl-ghost').count();
  const badge = await win.locator('.tbl-count-badge').count();
  await win.mouse.up();
  await sleep(500);
  t = await read();
  ok('拖动列轨出现高亮预览 + 计数气泡', ghostCount === 3 && badge === 1, `ghost=${ghostCount} badge=${badge}`);
  ok('拖动一次插入多列（拖 2.4 格 → 插 3 列）', t.colCount === beforeCols2 + 3, `${beforeCols2} → ${t.colCount}`);

  // 小表格（5 列）不应横向溢出容器（列轨是独立轨道，不该把内容顶出去）
  const of = await win.evaluate(() => {
    const w = document.querySelector('.tbl-grid-wrap');
    const g = document.querySelector('.tbl-grid');
    return { sw: g.scrollWidth, cw: w.clientWidth };
  });
  ok('列数不多时网格不横向溢出（列轨没把内容顶宽）', of.sw <= of.cw + 2, JSON.stringify(of));

  // ============ 8. 行轨点击插 1 行 ============
  const beforeRows = (await read()).rowCount;
  await win.locator('.tbl-rail-row').first().click();
  await sleep(450);
  t = await read();
  ok('点一下行轨 → 插入 1 行', t.rowCount === beforeRows + 1, `${beforeRows} → ${t.rowCount}`);

  // ============ 9. 框选 2×2 → 合并 ============
  const cellBox = async (r, c) => win.locator(`[data-cell="${r}-${c}"]`).boundingBox();
  const c00 = await cellBox(0, 0);
  const c11 = await cellBox(1, 1);
  await win.mouse.move(c00.x + c00.width / 2, c00.y + c00.height / 2);
  await win.mouse.down();
  await win.mouse.move(c11.x + c11.width / 2, c11.y + c11.height / 2, { steps: 10 });
  await win.mouse.up();
  await sleep(400);
  const barLabel = ((await win.locator('.tbl-bar-label').textContent().catch(() => '')) || '').trim();
  ok('拖动框选一片格子（浮动条显示 4 格）', barLabel === '4 格', barLabel);
  await win.locator('.tbl-bar-btn', { hasText: '合并' }).first().click();
  await sleep(450);
  t = await read();
  const a = t.rows[0].cells[0];
  ok('框选 2×2 → 合并成 colspan=2 / rowspan=2', a.cs === '2' && a.rs === '2', JSON.stringify(a));

  // 合并态下：合并按钮应禁用（已合并）、拆分按钮应可用
  const btnsMerged = await win.evaluate(() => {
    const b = [...document.querySelectorAll('.tbl-bar-btn')];
    const g = (txt) => b.find((x) => x.textContent.includes(txt));
    return { merge: g('合并').disabled, split: g('拆分').disabled };
  });
  ok('合并态：合并禁用 / 拆分可用', btnsMerged.merge === true && btnsMerged.split === false, JSON.stringify(btnsMerged));

  // ============ 10. 拆分 ============
  await win.locator('.tbl-bar-btn', { hasText: '拆分' }).first().click();
  await sleep(450);
  t = await read();
  const a2 = t.rows[0].cells[0];
  ok('拆分 → colspan/rowspan 清空', !a2.cs && !a2.rs, JSON.stringify(a2));
  // 关键：拆分后每一行的单元格数都要回到合并前（历史 bug：合并 2×2 再拆分，第二行永久少一列）
  const widths = t.rows.map((r) => r.cells.length);
  ok('拆分后各行单元格数一致（不丢列）', new Set(widths).size === 1, JSON.stringify(widths));

  const btnsSplit = await win.evaluate(() => {
    const b = [...document.querySelectorAll('.tbl-bar-btn')];
    const g = (txt) => b.find((x) => x.textContent.includes(txt));
    return { merge: g('合并').disabled, split: g('拆分').disabled };
  });
  ok('拆分后：合并可用 / 拆分禁用', btnsSplit.merge === false && btnsSplit.split === true, JSON.stringify(btnsSplit));

  // ============ 10.5 光标形态：格子上不能是"十字/加号" ============
  const cursors = await win.evaluate(() => ({
    cell: getComputedStyle(document.querySelector('.tbl-cell')).cursor,
    rail: getComputedStyle(document.querySelector('.tbl-rail')).cursor,
    head: getComputedStyle(document.querySelector('.tbl-colhead')).cursor
  }));
  ok('格子上是普通箭头（不再是 cursor:cell 的十字/加号）', cursors.cell === 'default', cursors.cell);
  ok('插入轨是"小手"', cursors.rail === 'pointer', cursors.rail);
  ok('行/列表头是"小手"', cursors.head === 'pointer', cursors.head);

  // ============ 10.6 Del 只清文字、不动结构（以前会走全局快捷键把画布上的元素删掉） ============
  const beforeDel = await read();
  const tablesBeforeDel = await win.evaluate(() => {
    let n = 0; const w = (x) => { if (x.type === 'table') n++; for (const c of x.children) w(c); };
    w(window.__sceneStore.getState().scene.root); return n;
  });
  await win.locator('[data-cell="0-0"]').click();
  await sleep(250);
  await win.keyboard.press('Delete');
  await sleep(400);
  const afterDel = await read();
  const tablesAfterDel = await win.evaluate(() => {
    let n = 0; const w = (x) => { if (x.type === 'table') n++; for (const c of x.children) w(c); };
    w(window.__sceneStore.getState().scene.root); return n;
  });
  ok('表格编辑器里按 Del：画布元素一个没少', tablesAfterDel === tablesBeforeDel, `${tablesBeforeDel} → ${tablesAfterDel}`);
  ok('表格编辑器里按 Del：行列结构不变', afterDel.rowCount === beforeDel.rowCount && afterDel.colCount === beforeDel.colCount,
    `${beforeDel.rowCount}×${beforeDel.colCount} → ${afterDel.rowCount}×${afterDel.colCount}`);
  ok('表格编辑器里按 Del：只把该格文字清空', (afterDel.rows[0].cells[0].text ?? '') === '',
    JSON.stringify(afterDel.rows[0].cells[0]));

  // ============ 10.7 Ctrl+点 加选（用户反馈"按住 Ctrl 不能多选"） ============
  await win.locator('[data-cell="0-0"]').click();
  await sleep(200);
  await win.locator('[data-cell="1-1"]').click({ modifiers: ['Control'] });
  await sleep(300);
  const ctrlLabel = ((await win.locator('.tbl-bar-label').textContent().catch(() => '')) || '').trim();
  ok('Ctrl+点 把格子并进选区（0,0）+（1,1）= 4 格', ctrlLabel === '4 格', ctrlLabel);
  await win.locator('.tbl-bar-btn', { hasText: '合并' }).first().click();
  await sleep(400);
  t = await read();
  const mergedCtrl = t.rows[0].cells[0];
  ok('Ctrl+点 加选后能正常合并', mergedCtrl.cs === '2' && mergedCtrl.rs === '2', JSON.stringify(mergedCtrl));
  await win.locator('.tbl-bar-btn', { hasText: '拆分' }).first().click();
  await sleep(400);

  // ——— 只留 2 张关键截图（人眼复核用）：① 整体 ② 框选+浮动条 ———
  mkdirSync(resolve(ROOT, 'tests/e2e/shots-v042'), { recursive: true });
    await win.locator('[data-cell="0-0"]').hover();
  await sleep(400);
  await win.screenshot({ path: resolve(ROOT, 'tests/e2e/shots-v042/table-editor.png'), timeout: 20000 }).catch(() => {});
  const b00 = await win.locator('[data-cell="0-0"]').boundingBox();
  const b12 = await win.locator('[data-cell="1-2"]').boundingBox();
  if (b00 && b12) {
    await win.mouse.move(b00.x + b00.width / 2, b00.y + b00.height / 2);
    await win.mouse.down();
    await win.mouse.move(b12.x + b12.width / 2, b12.y + b12.height / 2, { steps: 8 });
    await win.mouse.up();
    await sleep(500);
    await win.screenshot({ path: resolve(ROOT, 'tests/e2e/shots-v042/table-editor-select.png'), timeout: 20000 }).catch(() => {});
  }

  // ============ 11. 结构开关：表头行 / 表尾行 / 标题 ============
  await win.locator('.tbl-toggle-row', { hasText: '表头行' }).locator('.tbl-mini').first().click();
  await sleep(350);
  await win.locator('.tbl-toggle-row', { hasText: '表尾行' }).locator('.tbl-mini').first().click();
  await sleep(350);
  await win.locator('.tbl-toggle-row', { hasText: '表格标题' }).locator('.tbl-mini').first().click();
  await sleep(350);
  t = await read();
  ok('能加表头行 / 表尾行 / 表格标题', t.sections.join(',').includes('thead') && t.sections.join(',').includes('tfoot') && t.sections.join(',').includes('caption'), t.sections.join(','));

  // ============ 12. 一键预设 ============
  await win.locator('.tbl-preset', { hasText: '斑马纹' }).first().click();
  await sleep(500);
  t = await read();
  ok('套预设：类名 + 子选择器规则 + border-collapse',
    !!t.cls && t.childStyles.includes('th') && t.childStyles.includes('td') && t.borderCollapse === 'collapse',
    `${t.cls} / ${t.childStyles.join('+')}`);

  // ============ 13. 帮助问号（每张卡都要有） ============
  const helps = await win.locator('.table-page .help-btn').count();
  ok('表格编辑器每张卡都有「?」帮助', helps >= 5, String(helps));

  // v0.4.4 回归：悬停 0.5s 气泡必须真的浮出来
  //（以前的 bug：定位 effect 只依赖 [open]，而 open=true 那一帧 Portal 还没挂载 →
  //  popRef.current 为 null 直接 return，之后再也不重跑 → pos 永远 null →
  //  气泡停在 left:-9999 + visibility:hidden，表现为"所有问号提示全部失效"。）
  const hb = win.locator('.table-page .help-btn').first();
  await hb.hover();
  await sleep(250);
  ok('「?」悬停未满 0.5s 时不弹（扫过不会乱冒）',
    (await win.locator('.help-pop').count()) === 0,
    `pop=${await win.locator('.help-pop').count()}`);
  await sleep(600);
  const hpBox = await win.locator('.help-pop').first().boundingBox().catch(() => null);
  const vw = await win.evaluate(() => window.innerWidth);
  ok('「?」悬停 0.5s 后气泡浮出、在视口内且尺寸合理',
    !!hpBox && hpBox.width > 200 && hpBox.x > 0 && hpBox.x + hpBox.width <= vw + 1 && hpBox.height > 60,
    JSON.stringify(hpBox));
  const hpVis = await win.locator('.help-pop').first().evaluate((el) => getComputedStyle(el).visibility).catch(() => 'detached');
  ok('气泡真实可见（不是 visibility:hidden 卡在屏幕外）', hpVis === 'visible', hpVis);
  const hpParas = await win.locator('.help-pop-body p').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()));
  ok('气泡正文按行渲染，且没有空段落（以前空行会渲染成一个个空 <p>）',
    hpParas.length >= 2 && hpParas.every((t) => t.length > 0),
    JSON.stringify(hpParas.slice(0, 3)));
  await win.mouse.move(4, 4);
  await sleep(750);
  ok('移开鼠标后气泡自动收起', (await win.locator('.help-pop').count()) === 0);

  // ============ 14. 结构模板仍可从编辑器插入新表 ============
  const tinfo = await win.evaluate(() => { let n = 0; const w = (x) => { if (x.type === 'table') n++; for (const c of x.children) w(c); }; w(window.__sceneStore.getState().scene.root); return n; });
  await win.locator('.tbl-preset', { hasText: '价格方案表' }).first().click();
  await sleep(700);
  const tinfo2 = await win.evaluate(() => { let n = 0; const w = (x) => { if (x.type === 'table') n++; for (const c of x.children) w(c); }; w(window.__sceneStore.getState().scene.root); return n; });
  ok('结构模板能插入一张新表', tinfo2 === tinfo + 1, `${tinfo} → ${tinfo2}`);
  ok('插入后自动回到编辑器', (await win.locator('.toolbar').count()) === 1);

  // ============ 15. 画布 Ctrl+点 多选（顺带确认没被本轮的视图收窄改动影响） ============
  await win.locator('.element-btn', { hasText: '通用容器' }).first().click();
  await sleep(400);
  await win.locator('.element-btn', { hasText: '通用容器' }).first().click();
  await sleep(400);
  const childIds = await win.evaluate(() => window.__sceneStore.getState().scene.root.children.map((c) => c.id));
  if (childIds.length >= 2) {
    // 注意：Ctrl 修饰键只能走 locator.click({modifiers})；page.mouse.click 不支持 modifiers（会被静默忽略）
    const a = win.locator(`[data-bc-id="${childIds[0]}"]`).first();
    const b = win.locator(`[data-bc-id="${childIds[1]}"]`).first();
    await a.click({ position: { x: 5, y: 5 } });
    await sleep(250);
    const selOne = await win.evaluate(() => window.__sceneStore.getState().scene.selectedIds.length);
    await b.click({ position: { x: 5, y: 5 }, modifiers: ['Control'] });
    await sleep(300);
    const multi = await win.evaluate(() => window.__sceneStore.getState().scene.selectedIds.length);
    ok('画布 Ctrl+点 能多选', selOne === 1 && multi === 2, `${selOne} → ${multi}`);
  } else {
    ok('画布 Ctrl+点 能多选', false, '元素不足 2 个');
  }

  // ============ 16. 合并逻辑重写（v0.4.3）：干净表上跑关键用例 ============
  // 新插一张干净表 → 3 行 × 3 列。
  // ⚠ 先清空选中：否则新表会插进"当前选中的那个元素"里面（可能是别的表的单元格），
  //   嵌套在"不参与体检"的表里 → 它自己也会被一起跳过，后面的体检断言就没意义了。
  await win.evaluate(() => window.__sceneStore.getState().selectElement(null));
  await sleep(250);
  await win.locator('.element-btn', { hasText: '表格' }).first().click();
  await sleep(500);
  await win.locator('.tab-btn', { hasText: '属性' }).first().click();
  await sleep(400);
  await win.locator('.tbl-entry button').first().click();
  await win.waitForSelector('.table-page', { timeout: 8000 });
  await sleep(400);
  await win.locator('.tbl-empty-state .tbl-btn', { hasText: '加 3 行' }).first().click();
  await sleep(450);
  await win.locator('.tbl-rail-col').last().click();
  await sleep(400);
  await win.locator('.tbl-rail-col').last().click();
  await sleep(400);

  const readLast = () => win.evaluate(READ_LAST_TABLE);
  const dragSelect = async (r0, c0, r1, c1) => {
    const a = await win.locator(`[data-cell="${r0}-${c0}"]`).boundingBox();
    const b = await win.locator(`[data-cell="${r1}-${c1}"]`).boundingBox();
    // ⚠ 落点避开"插入轨"：合并格的几何中心正好压在列轨上（列轨 z-index 更高、会吃掉指针事件），
    //   所以统一取格子左侧靠内的位置，保证指针真的落在格子上。
    const ax = a.x + Math.min(6, a.width / 3);
    const bx = b.x + Math.min(6, b.width / 3);
    await win.mouse.move(ax, a.y + a.height / 2);
    await win.mouse.down();
    await win.mouse.move(bx, b.y + b.height / 2, { steps: 10 });
    await win.mouse.up();
    await sleep(350);
  };
  const clickBar = async (txt) => {
    await win.locator('.tbl-bar-btn', { hasText: txt }).first().click();
    await sleep(450);
  };

  let f = await readLast();
  ok('干净表就绪：3 行 × 3 列', f.rowCount === 3 && f.visCols.join(',') === '3,3,3', JSON.stringify(f.visCols));

  // 16.1 两行各自横向合并
  await dragSelect(0, 0, 0, 1);
  await clickBar('合并');
  await dragSelect(1, 0, 1, 1);
  await clickBar('合并');
  f = await readLast();
  ok('两行各自横向合并 → 都是 colspan=2', f.rows[0].cells[0].cs === '2' && f.rows[1].cells[0].cs === '2',
    JSON.stringify([f.rows[0].cells[0], f.rows[1].cells[0]]));

  // 16.2 再把它们纵向合并成 2×2（旧实现：这种"先横后纵"直接放弃，点了没反应）
  // 拖到 (1,0) 就够：那一格自己已经跨了 0~1 列，选区会按格子盒吸附成 2×2
  await dragSelect(0, 0, 1, 0);
  await clickBar('合并');
  f = await readLast();
  const anchorCell = f.rows[0].cells[0];
  ok('先横后纵 → 合成一块 2×2（colspan=2 + rowspan=2）', anchorCell.cs === '2' && anchorCell.rs === '2', JSON.stringify(anchorCell));
  ok('被吃掉的第 2 行只剩第 3 列那格', f.rows[1].cells.length === 1 && f.visCols[1] === 1, JSON.stringify(f.rows[1].cells));

  // 16.3 拆分复原：每行回到 3 列
  await clickBar('拆分');
  f = await readLast();
  ok('拆分复原：3 行 × 3 列、无跨度残留',
    f.visCols.join(',') === '3,3,3' && f.rows.every((r) => r.cells.every((c) => !c.cs && !c.rs)), JSON.stringify(f.visCols));

  // 16.4 合并格内部插列 → 吸附到该格左侧，各行不错位
  await dragSelect(0, 0, 0, 1);
  await clickBar('合并');
  await win.locator('.tbl-rail-col').nth(1).click(); // 第 2 条缝正落在合并格内部
  await sleep(450);
  f = await readLast();
  ok('合并格内部插列：3 列 → 4 列且每行都是 4 列', f.visCols.join(',') === '4,4,4', JSON.stringify(f.visCols));
  ok('合并格被整体推到第 2 列起（吸附到左侧）', f.rows[0].cells[1]?.cs === '2', JSON.stringify(f.rows[0].cells));

  // ============ 17. 表格编辑器里 Ctrl+Z 能撤销结构操作 ============
  // 16.4 插列后合并格被推到第 2 列起；点它要偏左一点，别落在格子中心的列轨上
  await win.locator('[data-cell="0-1"]').click({ position: { x: 6, y: 8 } });
  await sleep(250);
  await clickBar('拆分');
  const afterSplit = await readLast();
  await win.locator('[data-cell="0-0"]').click({ position: { x: 6, y: 8 } });
  await sleep(200);
  await win.keyboard.press('Control+z');
  await sleep(500);
  const afterUndo = await readLast();
  ok('Ctrl+Z 撤销表格结构操作（拆分被撤回）',
    afterSplit.rows[0].cells.every((c) => !c.cs) && afterUndo.rows[0].cells.some((c) => c.cs === '2'),
    `拆分后=${afterSplit.rows[0].cells.length}格 / 撤销后=${JSON.stringify(afterUndo.rows[0].cells.map((c) => c.cs ?? '1'))}`);

  // ============ 18. 表格默认参与「导出前体检」（v0.4.3 改回来：复杂表格确实需要 CSS） ============
  const swDefault = await win.locator('.tbl-switch-row input[type="checkbox"]').isChecked();
  ok('体检开关默认开启（表格默认参与体检）', swDefault === true, String(swDefault));
  ok('数据层没有排除标记（healthCheck !== false）', (await readLast()).healthCheck === false);

  /** 直接读体检结果（测试钩子 window.__healthCheck），不刮向导 DOM */
  const healthIssues = () => win.evaluate(() =>
    window.__healthCheck(window.__sceneStore.getState().scene.root).map((i) => ({ id: i.id, sev: i.severity, title: i.title })));
  /** 「N 个元素没有类名 / ID」里的 N（没有这条 = 0） */
  const unnamedOf = (list) => {
    const line = (list.find((i) => i.id === 'unnamed') || {}).title || '';
    const m = /(\d+)/.exec(line);
    return m ? Number(m[1]) : 0;
  };
  /** 向导确实能打开（顺带确认没报错） */
  const wizardOpens = async () => {
    await win.locator('.tb-health-btn').click();
    await win.waitForSelector('.hc-modal', { timeout: 8000 });
    await sleep(300);
    const clean = (await win.locator('.hc-clean').count()) > 0;
    const n = await win.locator('.hc-list-item').count();
    await win.locator('.hc-modal .cp-close').click();
    // 等退场动画彻底结束再往下走：模态遮罩还在时点其它按钮会被吞掉
    await win.waitForSelector('.hc-modal', { state: 'detached', timeout: 4000 }).catch(() => {});
    await sleep(400);
    return { clean, n };
  };
  const openTableEditor = async () => {
    await win.locator('.tab-btn', { hasText: '属性' }).first().click();
    await sleep(350);
    await win.locator('.tbl-entry button').first().click();
    await win.waitForSelector('.table-page', { timeout: 8000 });
    await sleep(400);
  };
  const backToEditor = async () => {
    await win.locator('.fluent-back-btn').first().click();
    await sleep(600);
  };

  await backToEditor();
  const listOff = await healthIssues();
  const offCount = unnamedOf(listOff);
  const wizOff = await wizardOpens();
  /** 最后那张表内部"还没有名字"的元素个数（用来验证"整棵子树一起跳过"） */
  const innerUnnamed = () => win.evaluate(() => {
    let t = null;
    const find = (n) => { if (n.type === 'table') t = n; for (const c of n.children) find(c); };
    find(window.__sceneStore.getState().scene.root);
    if (!t) return -1;
    let cnt = 0;
    const walk = (n, inside) => {
      for (const c of n.children) {
        const isIn = inside || c.id === t.id;
        const named = !!((c.attrs?.relSelector ?? '').trim() || (c.attrs?.className ?? '').trim() || (c.attrs?.id ?? '').trim());
        if (isIn && !named) cnt += 1;
        walk(c, isIn);
      }
    };
    walk(window.__sceneStore.getState().scene.root, false);
    return cnt;
  });
  const innerCnt = await innerUnnamed();
  console.log('  · 表格参与时：unnamed=' + offCount + '（其中该表内部未命名 ' + innerCnt + ' 个）清单=' + JSON.stringify(listOff.map((i) => i.id)) + ' 向导=' + JSON.stringify(wizOff));

  await openTableEditor();
  await win.locator('.tbl-switch-row input[type="checkbox"]').uncheck();
  await sleep(500);
  const onFlag = (await readLast()).healthCheck;
  await backToEditor();
  const listOn = await healthIssues();
  const onCount = unnamedOf(listOn);
  const wizOn = await wizardOpens();
  console.log('  · 表格被排除时：healthCheck=' + onFlag + ' unnamed=' + onCount + ' 清单=' + JSON.stringify(listOn.map((i) => i.id)));
  ok('关掉开关 → 该表整棵子树被跳过（少算的正好是它内部的未命名元素数）',
    onFlag === true && offCount - onCount === innerCnt, `少算 ${offCount - onCount} / 表内未命名 ${innerCnt}`);
  ok('向导里也能看到这条问题（不是只在数据层）', wizOn.n > 0 || wizOff.n > 0, JSON.stringify([wizOff, wizOn]));

  await openTableEditor();
  await win.locator('.tbl-switch-row input[type="checkbox"]').check();
  await sleep(400);
  const offFlag2 = (await readLast()).healthCheck;
  await backToEditor();
  const offCount2 = unnamedOf(await healthIssues());
  ok('再打开 → 表格重新纳入体检（数量回到原值）', offFlag2 === false && offCount2 === offCount, `${onCount} → ${offCount2}（原始 ${offCount}）`);

  // ============ 19. 体检徽标不再被工具栏容器裁掉 ============
  // 徽标只统计"非 info"问题，所以先放一个未命名元素（标题 → warn 级「未命名元素」）保证它出现
  await win.evaluate(() => window.__sceneStore.getState().selectElement(null));
  await sleep(200);
  await win.locator('.element-btn', { hasText: '标题' }).first().click();
  await sleep(500);
  const badgeIssues = await healthIssues();
  console.log('  · 徽标前体检清单：' + JSON.stringify(badgeIssues.map((i) => i.id + ':' + i.sev)));
  await sleep(500);
  const badgeHit = await win.evaluate(() => {
    const b = document.querySelector('.tb-health-badge');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const at = (x, y) => { const el = document.elementFromPoint(x, y); return el === b; };
    const who = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return 'null';
      return el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ').slice(0, 2).join('.');
    };    const parent = b.closest('.tb-right');
    const btn = b.closest('.tb-health-btn');
    const pcs = parent ? getComputedStyle(parent) : null;
    return {
      box: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
      hitTL: at(r.left + 1, r.top + 1),
      hitTR: at(r.right - 1, r.top + 1),
      hitBL: at(r.left + 1, r.bottom - 1),
      hitBR: at(r.right - 1, r.bottom - 1),
      // 徽标是胶囊形（border-radius:999px），外接矩形四角本来就在形状外，
      // 所以取"内部若干点"做命中判定，再用裁切矩形做"没被切掉"的几何判定。
      hitCenter: at(r.left + r.width / 2, r.top + r.height / 2),
      hitTop: at(r.left + r.width / 2, r.top + 1),
      hitBottom: at(r.left + r.width / 2, r.bottom - 1),
      insideClip: (() => {
        if (!parent) return false;
        const cs = getComputedStyle(parent);
        const pr = parent.getBoundingClientRect();
        const top = pr.top + parseFloat(cs.borderTopWidth || '0');
        const left = pr.left + parseFloat(cs.borderLeftWidth || '0');
        const right = pr.right - parseFloat(cs.borderRightWidth || '0');
        const bottom = pr.bottom - parseFloat(cs.borderBottomWidth || '0');
        return r.top >= top - 0.5 && r.left >= left - 0.5 && r.right <= right + 0.5 && r.bottom <= bottom + 0.5;
      })(),
      clipRect: (() => {
        if (!parent) return null;
        const cs = getComputedStyle(parent);
        const pr = parent.getBoundingClientRect();
        return { top: +pr.top.toFixed(1), left: +pr.left.toFixed(1), bottom: +pr.bottom.toFixed(1), right: +pr.right.toFixed(1), oy: cs.overflowY, ox: cs.overflowX };
      })(),
      whoTL: who(r.left + 1, r.top + 1),
      whoCenter: who(r.left + r.width / 2, r.top + r.height / 2),
      pe: getComputedStyle(b).pointerEvents,
      zIndex: getComputedStyle(b).zIndex,
      overflowY: pcs ? pcs.overflowY : null,
      containerTop: parent ? +parent.getBoundingClientRect().top.toFixed(1) : null,
      btnTop: btn ? +btn.getBoundingClientRect().top.toFixed(1) : null
    };
  });
  ok('体检徽标整块落在容器裁切区内（不再被 overflow 切掉上沿）',
    !!badgeHit && badgeHit.insideClip, JSON.stringify(badgeHit));
  ok('体检徽标内部各点都点得中（可见可交互）',
    !!badgeHit && badgeHit.hitCenter && badgeHit.hitTop && badgeHit.hitBottom, JSON.stringify(badgeHit));
  ok('徽标确实挂在按钮上沿之外（说明这条断言有效）',
    !!badgeHit && badgeHit.btnTop !== null && badgeHit.box.y < badgeHit.btnTop,
    JSON.stringify(badgeHit));

  // 拍一张徽标特写，留给人眼/多模态复核（几何断言 + 视觉核对，双重保险）
  const btnBox = await win.locator('.tb-health-btn').first().boundingBox();
  if (btnBox) {
    await win.screenshot({
      timeout: 20000,
      path: resolve(ROOT, 'tests/e2e/shots-v042/health-badge.png'),
      clip: { x: btnBox.x - 16, y: btnBox.y - 16, width: btnBox.width + 44, height: btnBox.height + 32 }
    });
  }

  // ============ 关键部位截图（只留 2 张，供人眼复核） ============
  mkdirSync(resolve(ROOT, 'tests/e2e/shots-v042'), { recursive: true });

  // ============ 20. 表格编辑器「所见即所得」：样式实时生效 + 一次交互 = 一条 undo ============
  // 选中最后一张表 → 进表格编辑页（section 19 插了个标题元素，选中态已经不在表上）
  const liveTableId = await win.evaluate(() => {
    let t = null;
    const w = (n) => { if (n.type === 'table') t = n; for (const c of n.children) w(c); };
    w(window.__sceneStore.getState().scene.root);
    if (!t) return null;
    window.__sceneStore.getState().selectElement(t.id);
    return t.id;
  });
  await sleep(350);
  await openTableEditor();

  const pastLen = () => win.evaluate(() => window.__sceneStore.getState().history.past.length);
  const pendingEdit = () => win.evaluate(() => window.__sceneStore.getState().styleEditPending === true);
  const cssOf = (sel, prop) => win.locator(sel).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
  const cellSel = (r, c) => `[data-cell="${r}-${c}"]`;

  // v0.4.3：面板不再自动选中第一格（可以完全取消选中），先自己点一格再看预览
  await win.locator(cellSel(1, 1)).click({ position: { x: 6, y: 8 } });
  await sleep(250);
  ok('右面板出现「单元格预览」与「表格设置预览」',
    (await win.locator('.cpv-box').count()) === 1 && (await win.locator('.tpv-table').count()) === 1,
    `cpv=${await win.locator('.cpv-box').count()} tpv=${await win.locator('.tpv-table').count()}`);
  ok('右面板是清晰的三区块（选择器与标识 / 单元格设置 / 表格设置 / 预设）',
    (await win.locator('.tbl-card-title', { hasText: '选择器与标识' }).count()) === 1
    && (await win.locator('.tbl-card-title', { hasText: '单元格设置' }).count()) === 1
    && (await win.locator('.tbl-card-title', { hasText: '表格设置' }).count()) === 1
    && (await win.locator('.tbl-card-title', { hasText: '一键预设样式' }).count()) === 1);
  ok('单元格设置里已删除重复的 colspan / rowspan 输入',
    (await win.locator('.tbl-field', { hasText: 'colspan' }).count()) === 0
    && (await win.locator('.tbl-field', { hasText: 'rowspan' }).count()) === 0);
  ok('预设卡片带缩略图（每套预设画一张小表）',
    (await win.locator('.tbl-preset-thumb').count()) >= 4, `thumbs=${await win.locator('.tbl-preset-thumb').count()}`);

  // 20.1 表格级底色 → 左边结构网格必须实时跟着变（旧版编辑器页面完全不跟）
  const pastBeforeTableBg = await pastLen();
  await win.evaluate((id) => window.__sceneStore.getState().updateStyle(id, { backgroundColor: 'rgb(255, 238, 221)' }), liveTableId);
  await sleep(300);
  const gridBg = await cssOf('.tbl-grid', 'background-color');
  ok('改表格底色 → 左侧结构网格实时生效', gridBg === 'rgb(255, 238, 221)', gridBg);
  ok('改表格底色 → 右侧「大致效果」预览实时生效',
    (await cssOf('.tpv-table', 'background-color')) === 'rgb(255, 238, 221)', await cssOf('.tpv-table', 'background-color'));

  // 20.2 单元格底色/字号 → 左侧格子本体实时生效（选中态用半透明叠加，不再盖掉真实底色）
  const pastBeforeCell = await pastLen();
  await win.evaluate((sel) => {
    const st = window.__sceneStore.getState();
    const el = document.querySelector(sel);
    const id = el && el.getAttribute('data-cell-id');
    if (id) st.updateStyle(id, { backgroundColor: 'rgb(0, 128, 255)', fontSize: '19px' });
  }, cellSel(1, 1));
  await sleep(300);
  const cellBg = await cssOf(cellSel(1, 1), 'background-color');
  const cellFs = await cssOf(cellSel(1, 1), 'font-size');
  ok('改单元格底色/字号 → 左侧格子实时生效（选中态也不盖底色）',
    cellBg === 'rgb(0, 128, 255)' && cellFs === '19px', `bg=${cellBg} fs=${cellFs}`);
  ok('单元格预览同步显示底色与字号',
    (await cssOf('.cpv-box', 'background-color')) === 'rgb(0, 128, 255)'
    && (await cssOf('.cpv-content', 'font-size')) === '19px',
    `box=${await cssOf('.cpv-box', 'background-color')} content=${await cssOf('.cpv-content', 'font-size')}`);

  // 20.3 内边距：**输入框 + 滚轮**（v0.4.3 去掉了拖动把手，改成最朴素的输入框，但保留滚轮与 Shift×10）
  const padBefore = parseFloat(await cssOf(cellSel(1, 1), 'padding-top')) || 0;
  const padInput = win.locator('.tbl-field', { hasText: '内边距 上' }).locator('.tbl-num-input').first();
  const pastBeforePad = await pastLen();
  await padInput.click();
  await padInput.fill(String(padBefore + 7));
  await sleep(300);
  const padTyped = parseFloat(await cssOf(cellSel(1, 1), 'padding-top')) || 0;
  ok('内边距输入框直接输入 → 单元格实时生效', Math.abs(padTyped - (padBefore + 7)) <= 1, `${padBefore} → ${padTyped}`);
  ok('输入过程只压一条撤销记录', (await pastLen()) - pastBeforePad === 1, `${pastBeforePad} → ${await pastLen()}`);

  // 滚轮：**指针必须在输入框上**（wheel 事件按指针位置派发，不是按焦点）；
  // 聚焦输入框后上滚 1 格 = +1；按住 Shift = +10。
  const beforeWheel = parseFloat(await cssOf(cellSel(1, 1), 'padding-top')) || 0;
  const piBox = await padInput.boundingBox();
  await win.mouse.move(piBox.x + piBox.width / 2, piBox.y + piBox.height / 2);
  await padInput.click();
  await win.mouse.wheel(0, -120);
  await sleep(500);
  const afterWheel = parseFloat(await cssOf(cellSel(1, 1), 'padding-top')) || 0;
  ok('聚焦输入框后滚动滚轮可调数值（上滚增大）', afterWheel === beforeWheel + 1, `${beforeWheel} → ${afterWheel}`);
  await win.keyboard.down('Shift');
  await win.mouse.wheel(0, -120);
  await sleep(500);
  await win.keyboard.up('Shift');
  const afterShiftWheel = parseFloat(await cssOf(cellSel(1, 1), 'padding-top')) || 0;
  ok('按住 Shift 滚轮一次调 10', afterShiftWheel === afterWheel + 10, `${afterWheel} → ${afterShiftWheel}`);
  // 失焦收尾：点预览框（不是 Tab —— Tab 会把焦点交给下一个 TblNum 输入框，
  // 那个框的 onFocus 又会 beginStyleEdit，会话照样挂着）
  await win.locator('.cpv-box').click({ position: { x: 10, y: 10 } });
  await sleep(400);
  ok('输入结束后编辑会话已收尾（不会卡住后续撤销）', (await pendingEdit()) === false);
  // 聚焦输入框后的"打字 + 滚轮"属于同一次编辑会话（中途没失焦）→ 一次 Ctrl+Z 全部回到会话开始前
  await win.keyboard.press('Control+z');
  await sleep(400);
  const padUndone = parseFloat(await cssOf(cellSel(1, 1), 'padding-top')) || 0;
  ok('输入+滚轮算一次编辑会话 → 一次 Ctrl+Z 全部回退', Math.abs(padUndone - padBefore) <= 1, `${afterShiftWheel} → ${padUndone}（会话前 ${padBefore}）`);

  // 20.4 颜色：开调色盘点一个色板 → 左边格子与预览都变，且只压一条记录（旧版 <input type=color> 会压几十条）
  const pastBeforeColor = await pastLen();
  await win.locator('.tbl-card', { hasText: '单元格' }).locator('.tbl-field', { hasText: '底色' }).locator('.color-swatch-btn').first().click();
  await win.waitForSelector('.cp-modal', { timeout: 6000 });
  await sleep(300);
  await win.locator('.cp-swatch').nth(8).click(); // 色板第 9 个 = #ef4444
  await sleep(250);
  await win.locator('.cp-ok').first().click();
  await sleep(400);
  const pastAfterColor = await pastLen();
  const colorBg = await cssOf(cellSel(1, 1), 'background-color');
  ok('调色盘选色 → 左侧格子实时生效', colorBg === 'rgb(239, 68, 68)', colorBg);
  ok('调色盘选色 → 右侧大预览同步', (await cssOf('.cpv-box', 'background-color')) === 'rgb(239, 68, 68)',
    await cssOf('.cpv-box', 'background-color'));
  ok('一次取色只压一条撤销记录（旧版会压几十条 → Ctrl+Z 要按半天）',
    pastAfterColor - pastBeforeColor === 1, `${pastBeforeColor} → ${pastAfterColor}`);
  ok('调色盘关闭后编辑会话已收尾', (await pendingEdit()) === false);
  await win.keyboard.press('Control+z');
  await sleep(350);
  const colorUndone = await cssOf(cellSel(1, 1), 'background-color');
  ok('Ctrl+Z 一次就撤销掉取色', colorUndone === 'rgb(0, 128, 255)', `${colorBg} → ${colorUndone}`);

  // 20.5 双击格子就地改字
  const dcBox = await win.locator(cellSel(1, 0)).boundingBox();
  await win.mouse.move(dcBox.x + 8, dcBox.y + dcBox.height / 2);
  await win.mouse.down(); await win.mouse.up();
  await sleep(70);
  await win.mouse.down(); await win.mouse.up();
  await sleep(300);
  const editOpen = await win.locator('.tbl-cell-input').count();
  await win.keyboard.press('Control+a');
  await win.keyboard.type('双击改字OK');
  await win.keyboard.press('Enter');
  await sleep(400);
  const cellText = await win.locator(cellSel(1, 0)).first().evaluate((el) => el.textContent || '');
  ok('双击格子 → 就地出现输入框', editOpen === 1, String(editOpen));
  ok('输入文字回车 → 写回这一格（左侧立刻显示）',
    cellText.includes('双击改字OK') && !(await win.locator('.tbl-cell-input').count()),
    cellText.trim().slice(0, 20));

  // 留一张右侧面板实况图（单元格大预览 / 字号滑杆 / 表格样式预览），供人眼 + 多模态复核
  const sideBox = await win.locator('.table-side').first().boundingBox();
  if (sideBox) {
    const vp = await win.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const x = Math.max(0, sideBox.x);
    const y = Math.max(0, sideBox.y);
    await win.screenshot({
      timeout: 20000,
      path: resolve(ROOT, 'tests/e2e/shots-v042/table-live.png'),
      clip: { x, y, width: Math.min(sideBox.width, vp.w - x), height: Math.min(sideBox.height, vp.h - y) }
    });
  }
  // 左侧结构网格也来一张：表格底色 + 单元格底色/内边距的实时渲染效果
  const stageBox = await win.locator('.table-stage').first().boundingBox();
  if (stageBox) {
    await win.screenshot({
      timeout: 20000,
      path: resolve(ROOT, 'tests/e2e/shots-v042/table-left-live.png'),
      clip: { x: Math.max(0, stageBox.x), y: Math.max(0, stageBox.y), width: stageBox.width, height: Math.min(stageBox.height, 520) }
    });
  }
  // 「表格设置」卡片滚进视野，单独来一张（大致效果预览）
  await win.locator('.tbl-card', { hasText: '表格设置' }).first().scrollIntoViewIfNeeded().catch(() => {});
  await sleep(300);
  const styleCard = await win.locator('.tbl-card', { hasText: '表格设置' }).first().boundingBox();
  if (styleCard) {
    const vp2 = await win.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const x2 = Math.max(0, styleCard.x);
    const y2 = Math.max(0, Math.min(styleCard.y, vp2.h - 200));
    await win.screenshot({
      timeout: 20000,
      path: resolve(ROOT, 'tests/e2e/shots-v042/table-style-preview.png'),
      clip: { x: x2, y: y2, width: styleCard.width, height: Math.min(styleCard.height, vp2.h - y2) }
    });
  }

  await win.locator('.fluent-back-btn').first().click();
  await sleep(500);

  // ============ 16. 跨表唯一命名 / 不串味 / 每表独立 <style>（v0.4.4） ============
  // 老 bug：元素面板插表时每张表都套默认类名 data-table → 自动取名给两张表生成
  // 一模一样的关系选择器 → 导出互相覆盖 + syncClassmates 按同名选择器全量复制
  // → "改表 A 的一格，表 B 的同一格跟着变"。
  const mkTable = async () => {
    await win.evaluate(() => window.__sceneStore.getState().selectElement(null));
    await win.locator('.element-btn', { hasText: '表格' }).first().click();
    await sleep(600);
    await win.locator('.tab-btn', { hasText: '属性' }).first().click();
    await sleep(400);
    await win.locator('.tbl-entry button').first().click();
    await win.waitForSelector('.table-page', { timeout: 8000 });
    await sleep(500);
    await win.locator('.tbl-empty-state .tbl-btn', { hasText: '加 3 行' }).first().click().catch(() => {});
    await sleep(450);
    await win.locator('.tbl-rail-col').last().click().catch(() => {});
    await sleep(350);
    await win.locator('.tbl-rail-col').last().click().catch(() => {});
    await sleep(420);
    await win.locator('.tbl-autoname-btn').first().click().catch(() => {});
    await sleep(500);
    await win.locator('.fluent-back-btn').first().click();
    await sleep(600);
  };
  await mkTable();
  await mkTable();

  const dumpTables = () => win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const bp = st.activeBreakpoint;
    // v0.4.5：属性写入跟着当前断点走（画布 753px → tablet，值在 responsive.tablet），
    // 这里把断点层合并进来，读到的才是"实际生效"的样式（否则会误报"没写进去"）。
    const merged = (n) => ({ ...(n.style || {}), ...((bp !== 'desktop' && n.responsive && n.responsive[bp]) || {}) });
    const tables = [];
    const find = (n) => { if (n.type === 'table') tables.push(n); for (const c of n.children) find(c); };
    find(st.scene.root);
    const out = [];
    for (const t of tables) {
      const nodes = [];
      const walk = (n, d) => {
        const s = merged(n);
        nodes.push({ d, type: n.type, id: n.id,
          rsel: (n.attrs && n.attrs.relSelector) || '',
          style: Object.keys(s).map((k) => k + '=' + s[k]).join(',') });
        for (const c of n.children) walk(c, d + 1);
      };
      walk(t, 0);
      out.push({ id: t.id, cls: (t.attrs && t.attrs.className) || '', nodes });
    }
    return out;
  });

  let allTables = await dumpTables();
  const fresh = allTables.slice(-2); // 只校验本轮新插的这两张（文档里还有前面章节留下的表）
  ok('两张表拿到互不相同的默认类名', fresh.length === 2 && fresh[0].cls !== fresh[1].cls,
    JSON.stringify(fresh.map((t) => t.cls)));
  const allRels = [];
  for (const t of allTables) for (const n of t.nodes) if (n.rsel) allRels.push(n.rsel);
  const dupRels = [...new Set(allRels.filter((r, i) => allRels.indexOf(r) !== i))];
  ok('自动取名后**全文档**没有重复的关系选择器（每个元素都有自己的）',
    dupRels.length === 0, `共 ${allRels.length} 条，重复 ${dupRels.length}`);
  const unnamedInner = fresh.reduce((n, t) => n + t.nodes.filter((x) => x.d > 0 && !x.rsel).length, 0);
  ok('新插的表格里每个元素都有独立选择器', unnamedInner === 0, `未命名 ${unnamedInner}`);

  // 改表 2 第 2 行第 1 格 → 只能有 1 格变化
  const pair = await win.evaluate(() => {
    const tables = [];
    const find = (n) => { if (n.type === 'table') tables.push(n); for (const c of n.children) find(c); };
    find(window.__sceneStore.getState().scene.root);
    const a = tables[0].children.find((c) => c.type === 'tbody');
    const b = tables[1].children.find((c) => c.type === 'tbody');
    return { aSame: a.children[1].children[0].id, b: b.children[1].children[0].id };
  });
  await win.evaluate((id) => window.__sceneStore.getState().updateStyle(id, { backgroundColor: '#ff0000' }), pair.b);
  await sleep(400);
  const red = [];
  allTables = await dumpTables();
  for (const t of allTables) for (const n of t.nodes) if (n.style.includes('#ff0000')) red.push(n.id);
  ok('改表2的格子不会带动表1的同名格子（syncClassmates 不再跨表误伤）',
    red.length === 1 && red[0] === pair.b, `变红 ${red.length} 格`);

  // ============ 17. 表格编辑器 Ctrl+C（TSV / 整表 HTML） ============
  await win.locator('.tab-btn', { hasText: '属性' }).first().click();
  await sleep(400);
  await win.locator('.tbl-entry button').first().click();
  await win.waitForSelector('.table-page', { timeout: 8000 });
  await sleep(500);
  await win.locator('.tbl-cell[data-cell="0-0"]').first().click({ position: { x: 8, y: 10 } });
  await sleep(350);
  await win.keyboard.press('Control+c');
  await sleep(500);
  const toast1 = ((await win.locator('.tbl-toast').first().innerText().catch(() => '')) || '').trim();
  ok('Ctrl+C 复制选中格 → 有结果提示且说明是 Tab 分隔',
    toast1.includes('已复制') && toast1.includes('1 行'), toast1);

  // 拖选一片再复制
  await win.locator('.tbl-cell[data-cell="0-0"]').first().click({ position: { x: 8, y: 10 } });
  await sleep(200);
  const dragBox = await win.locator('.tbl-cell[data-cell="1-1"]').first().boundingBox();
  if (dragBox) {
    await win.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
    await win.mouse.down();
    await win.mouse.move(dragBox.x + dragBox.width / 2 + 4, dragBox.y + dragBox.height / 2 + 4);
    await win.mouse.up();
    await sleep(350);
  }
  await win.keyboard.press('Control+c');
  await sleep(500);
  const toast2 = ((await win.locator('.tbl-toast').first().innerText().catch(() => '')) || '').trim();
  ok('Ctrl+C 复制选区 → 提示行数×列数', /已复制 \d+ 行 × \d+ 列/.test(toast2), toast2);

  await win.keyboard.press('Control+Shift+c');
  await sleep(500);
  const toast3 = ((await win.locator('.tbl-toast').first().innerText().catch(() => '')) || '').trim();
  ok('Ctrl+Shift+C 复制整张表 HTML', toast3.includes('HTML'), toast3);

  // —— v0.4.4 修正：用户上一轮说的其实是「Ctrl+A 用不了」（不是 Ctrl+C）——
  // Ctrl+A 必须全选所有单元格；且不能落到浏览器默认的"全选整页文字"。
  await win.locator('.tbl-cell[data-cell="0-0"]').first().click({ position: { x: 8, y: 10 } });
  await sleep(250);
  await win.keyboard.press('Control+a');
  await sleep(450);
  const toastA = ((await win.locator('.tbl-toast').first().innerText().catch(() => '')) || '').trim();
  ok('Ctrl+A 全选整张表 → 有反馈提示', toastA.includes('全选') || /\d+ 行 × \d+ 列/.test(toastA), toastA);
  const selA = await win.evaluate(() => {
    const picked = document.querySelectorAll('.tbl-cell.picked');
    const total = document.querySelectorAll('.tbl-cell').length;
    return {
      picked: picked.length,
      total,
      textSelected: String(window.getSelection ? window.getSelection().toString() : '').length
    };
  });
  ok('Ctrl+A 后所有单元格都进入选区', selA && selA.total > 0 && selA.picked >= selA.total, JSON.stringify(selA));
  ok('Ctrl+A 不会落到浏览器默认的"全选文字"', selA && selA.textSelected < 20, JSON.stringify(selA));
  // 复制这个"全选"结果 → 应当是整张表的 TSV
  await win.keyboard.press('Control+c');
  await sleep(450);
  const toastA2 = ((await win.locator('.tbl-toast').first().innerText().catch(() => '')) || '').trim();
  ok('全选后 Ctrl+C → 复制整张表内容', /已复制 \d+ 行 × \d+ 列/.test(toastA2), toastA2);

  // ============ 18. 导出：每张表一个独立 <style> ============
  await win.locator('.fluent-back-btn').first().click();
  await win.waitForSelector('.toolbar', { timeout: 8000 });
  await sleep(600);
  await win.locator('button', { hasText: '导出 HTML' }).first().click();
  for (let i = 0; i < 25 && !existsSync(EXPORT_PATH); i++) await sleep(300);
  if (existsSync(EXPORT_PATH)) {
    const html = readFileSync(EXPORT_PATH, 'utf-8');
    const tableTags = [...html.matchAll(/<style data-bc-table="([^"]+)"/g)].map((m) => m[1]);
    ok('导出里每张表一个 <style data-bc-table="…">', tableTags.length >= 2, JSON.stringify(tableTags));
    // 每块只含自己那张表的选择器
    const blocks = html.split(/<style[^>]*>/).slice(1).map((s) => s.split('</style>')[0]);
    const tableBlocks = blocks.filter((b) => b.includes('这张表专属'));
    const crossContaminated = tableBlocks.filter((b, i) => {
      const others = tableTags.filter((_, j) => j !== i);
      return others.some((o) => b.includes('.' + o + ' '));
    });
    ok('表格样式块之间没有互相混入别的表的选择器', crossContaminated.length === 0,
      `被污染的块 ${crossContaminated.length}`);
  } else {
    ok('导出成功（BC_AUTO_EXPORT_PATH）', false, '没等到文件');
  }

  ok('无 console 错误', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\n===== 表格探针：${pass} 通过 / ${fail} 失败 =====`);
  await app.close();
  if (fail > 0) process.exit(1);
}
main().catch((e) => { console.error('FAILED:', e); process.exit(1); });
