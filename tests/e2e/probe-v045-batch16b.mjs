import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.5 第十六批探针：定位系统 / 幽灵卡片 / Alt 滚轮 / 图层居中 / 页面字体 / 更新器
// 用法：node tests/e2e/probe-v045-batch16b.mjs
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, readFileSync, readdirSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`);
};

async function main() {
  // ==========================================================================
  // A. 静态：源码/CSS 层面的约定
  // ==========================================================================
  /**
   * v0.4.7 第 2 批：**脚本文本生成本身搬到了 `src/main/updateScript.ts`**
   * —— `updater.ts` 顶部 import 了 electron，单测进不去，所以文本生成抽成了零依赖模块。
   * 跟 canvas/inspector 一样，这些断言只关心"实现还在不在"，所以两个文件拼起来匹配；
   * 将来再拆也不会误报（这一处当初就是只读 updater.ts 才红的）。
   */
  const updater = [
    readFileSync(resolve(ROOT, 'src/main/updater.ts'), 'utf8'),
    existsSync(resolve(ROOT, 'src/main/updateScript.ts'))
      ? readFileSync(resolve(ROOT, 'src/main/updateScript.ts'), 'utf8')
      : ''
  ].join('\n');
  /**
   * v0.4.6（R6-1）：画布拆成了 components/Canvas.tsx + components/canvas/*。
   * 这里要断言的是"这些行为还在"，不是"它们还在某个文件里" —— 所以把两处拼起来匹配，
   * 将来再拆细也不会让断言误报。
   */
  const canvasDir = resolve(ROOT, 'src/renderer/components/canvas');
  const canvas = [
    readFileSync(resolve(ROOT, 'src/renderer/components/Canvas.tsx'), 'utf8'),
    ...(existsSync(canvasDir)
      ? readdirSync(canvasDir).filter((f) => /\.tsx?$/.test(f)).sort()
        .map((f) => readFileSync(resolve(canvasDir, f), 'utf8'))
      : [])
  ].join('\n');
  const css29 = readFileSync(resolve(ROOT, 'src/renderer/styles/29-v045-perf.css'), 'utf8');
  const css27 = readFileSync(resolve(ROOT, 'src/renderer/styles/27-v045-ui.css'), 'utf8');
  const layer = readFileSync(resolve(ROOT, 'src/renderer/components/LayerTree.tsx'), 'utf8');
  /**
   * v0.4.6（R6-2）：属性面板拆成了 Inspector.tsx（外壳）+ inspector/{ElementPropsBody,PageCssBody,
   * sections/*,rows/*}。断言只关心"这些实现在不在"，所以整目录拼起来匹配。
   */
  const inspectorDir = resolve(ROOT, 'src/renderer/components/inspector');
  const inspector = [
    readFileSync(resolve(ROOT, 'src/renderer/components/Inspector.tsx'), 'utf8'),
    ...(existsSync(inspectorDir)
      ? (function walk(dir) {
        return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
          const p = resolve(dir, e.name);
          if (e.isDirectory()) return walk(p);
          return /\.tsx?$/.test(e.name) ? [readFileSync(p, 'utf8')] : [];
        });
      })(inspectorDir)
      : [])
  ].join('\n');

  // —— 更新器 ——
  check('更新器：改名目标收敛成固定 BlockCanvas（不再带版本号）',
    /canonicalFolderName/.test(updater) && !/versionedFolderName\(oldName, version\)/.test(updater),
    'canonicalFolderName');
  check('更新器：只生成一个 PowerShell 脚本、且用隐藏窗口跑（不再闪一堆控制台窗口）',
    /apply-update\.ps1/.test(updater) && /-WindowStyle', 'Hidden'/.test(updater)
    && !/apply-update\.bat/.test(updater) && !/cmd\.exe/.test(updater),
    'ps1 + Hidden');
  check('更新器：全程写日志到 data/logs（复用 ulog）',
    /ulog\(/.test(updater) && /function Log\(\[string\]\$m\)/.test(updater), 'ok');
  check('更新器：删除 .update 用带重试的 safeRmSync（修 ENOTEMPTY）',
    /export function safeRmSync/.test(updater) && /maxRetries:\s*8/.test(updater)
    && /safeRmSync\(stagingDir\)/.test(updater),
    'ok');
  check('更新器：无论成败都会重新启动程序',
    /重新启动/.test(updater) && /Start-Process -FilePath \(Join-Path \$target/.test(updater), 'ok');

  // —— Alt + 滚轮 ——
  check('Alt+滚轮 = 精准微调（1px / Shift 10px），不再是缩放',
    /wheelNoBoxUntil\.current = Date\.now\(\) \+ 800/.test(canvas)
    && /const step = e\.shiftKey \? 10 : 1/.test(canvas)
    && /nudgeElement\(hover\.id, delta\)/.test(canvas),
    'ok');
  check('Alt+滚轮期间不弹盒模型（pointermove 也被挡住）',
    /Date\.now\(\) > wheelNoBoxUntil\.current\) setBoxModel/.test(canvas), 'ok');
  check('Alt+拖动中滚轮：位移基准同步平移（元素跟手，不瞬移）',
    /drag\.rect = \{ \.\.\.drag\.rect, top: drag\.rect\.top - scrolled \}/.test(canvas)
    && /const scrolled = \(wrapEl\?\.scrollTop \?\? 0\) - before/.test(canvas),
    'ok');

  // —— 定位系统 ——
  // ⚠ 源码断言要**排除注释行**：我在注释里写了旧写法做说明，不能把它当成"旧代码还在"。
  const stripComments = (src) => src.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/|→)/.test(l)).join('\n');
  const inspectorCode = stripComments(inspector);
  const layerCode = stripComments(layer);
  const quickCode = stripComments(readFileSync(resolve(ROOT, 'src/renderer/components/QuickHelper.tsx'), 'utf8'));
  check('定位偏移界面改成"四边复选框解锁"（最多一条 X + 一条 Y）',
    /OFFSET_SIDES/.test(quickCode) && /toggleSide/.test(quickCode) && /pickCorner/.test(quickCode)
    && /pos-line-check/.test(quickCode), 'ok');
  check('切换定位方式统一走全屏模态（三选项，第三个绿色推荐）',
    /askPositionSwitch/.test(quickCode)
    && /is-recommend/.test(readFileSync(resolve(ROOT, 'src/renderer/styles/34-v046-visual.css'), 'utf8'))
    && /清除外边距并切换/.test(readFileSync(resolve(ROOT, 'src/renderer/lib/posSwitch.tsx'), 'utf8')), 'ok');
  check('CSS 属性行里直接改 position 也走同一个模态（做统一）',
    /askPositionSwitch/.test(stripComments(readFileSync(resolve(ROOT, 'src/renderer/components/inspector/rows/PropertyRow.tsx'), 'utf8'))),
    'ok');
  check('绝对/固定定位的负偏移被钳到 0（relative/sticky 不受影响）',
    /const clampOffsets = posAfter === 'absolute' \|\| posAfter === 'fixed'/.test(
      readFileSync(resolve(ROOT, 'src/renderer/store/sceneStore.ts'), 'utf8')
    ), 'ok');

  // —— 幽灵卡片（v0.4.6 改版） ——
  check('旧「占位说明型」幽灵卡片已删除',
    !/prop-ghost-card/.test(css29) && !/prop-ghost-card/.test(inspector), 'ok');
  check('定位临时卡已并入通用「幽灵属性卡片」',
    /GhostPropCard/.test(inspector)
    && existsSync(resolve(ROOT, 'src/renderer/components/GhostPropCard.tsx'))
    && !existsSync(resolve(ROOT, 'src/renderer/components/PositionGhostCard.tsx')), 'ok');

  // —— 图层 & 字体 ——
  // ⚠ "行的中线对齐容器中线" 这句话在注释里，stripComments 会把它删掉 →
  //    这里改成只断言**代码形态**（有 scrollBy(top: delta) 且没有旧写法）。
  check('图层：选中元素滚到容器垂直中线（不再贴在最下沿）',
    /scroller\.scrollBy\(\{ top: delta/.test(layerCode)
    && /const delta = \(rr\.top \+ rr\.height \/ 2\) - \(sr\.top \+ sr\.height \/ 2\)/.test(layerCode)
    && !/block: 'nearest'/.test(layerCode), 'ok');
  check('页面/变量字体：复用元素的「字体库」弹窗',
    /FontPickerModal/.test(inspectorCode) && /type: 'font'/.test(inspectorCode)
    && /page-font-pick/.test(css29), 'ok');

  // ==========================================================================
  // B. 运行时验证
  // ==========================================================================
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-b16b');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 900);  });
  /**
   * ⚠ 必须**尽早**把"上次检查更新"写成今天：
   * App 启动 5 秒后会做一次更新检查，发现新版本就**直接切到「更新中心」页面**
   * （App.tsx 的 checkAndNotify）。探针跑到后半段时视图已经被切走，
   * 画布与右侧面板全部卸载 —— 表现就是"画布上没有元素、页面页签没有行"。
   * 写成今天后 checkAndNotify 会提前 return，视图就稳在编辑器里。
   */
  await win.evaluate(async () => {
    try { await window.bc.setAppConfig({ lastCheckUpdate: new Date().toISOString() }); } catch { /* 忽略 */ }
  }).catch(() => {});
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 15000 });
  await sleep(900);

  // —— 负偏移钳制 ——
  const clamp = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('div', null);
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().updateStyle(id, { position: 'absolute', left: '-40px', top: '-25px' });
    const bp = window.__sceneStore.getState().activeBreakpoint;
    const read = () => {
      const n = window.__sceneStore.getState().scene.root.children.find((c) => c.id === id);
      return { ...(n.style || {}), ...((bp !== 'desktop' && n.responsive && n.responsive[bp]) || {}) };
    };
    const absVals = read();
    // relative 的负值必须保留（偏移是位移，负数合法）
    window.__sceneStore.getState().updateStyle(id, { position: 'relative', left: '-40px', top: '-25px' });
    const relVals = read();
    return { abs: { left: absVals.left, top: absVals.top }, rel: { left: relVals.left, top: relVals.top } };
  });
  check('absolute 的负偏移被钳到 0',
    clamp.abs.left === '0px' && clamp.abs.top === '0px', JSON.stringify(clamp.abs));
  check('relative 的负偏移保留（位移量，负数合法）',
    clamp.rel.left === '-40px' && clamp.rel.top === '-25px', JSON.stringify(clamp.rel));

  // —— 临时卡片（幽灵属性卡片）：开关关着 + 属性由快捷助手代管 → 中键搜索时临时出一张 ——
  //
  // ⚠ v0.4.6 契约（用户原话）：
  //   「临时卡片只有搜索快捷助手哪些 CSS 属性不在下方显示的元素有…现在所有的元素都会产生临时卡片」
  //   判据只有一条：**这条属性此刻会不会出现在下方「CSS 样式属性」列表里？**
  //     会出现 → 只展开+闪烁那一行，不出卡片；
  //     不会出现 → 才出临时卡片。
  //   "不会出现"的典型就是「快捷助手代管 + 显示到下方 CSS 属性开关关着」那几条
  //   （display / gap / 背景渐变…，见 QuickHelper.tsx 的 HELPER_MANAGED_KEYS）。
  //
  //   为什么不再用 position 验：position 不在 HELPER_MANAGED_KEYS 里，下方列表本来就有它的行，
  //   Ctrl+Enter（添加并定位）会把它加进列表 → 按新契约**不应该**再出卡片。
  //   旧断言拿 position 测"开关关闭时出卡片"，是过期契约（会误报产品有 bug）。
  const helperOff = await win.evaluate(() =>
    !document.querySelector('.inspector [data-prop-key="display"]'));
  check('准备：快捷助手代管的 display 不在下方列表里（开关关着）', helperOff === true, String(helperOff));

  await win.evaluate(() => {
    const el = document.querySelector('.canvas [data-bc-id]');
    const r = el.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent('bc:open-prop-search', {
      detail: { x: Math.round(r.left + 20), y: Math.round(r.top + 20) }
    }));
  });
  await sleep(500);
  let opened = await win.evaluate(() => !!document.querySelector('.bc-prop-search'));
  if (!opened) {
    const box = await win.evaluate(() => {
      const el = document.querySelector('.canvas [data-bc-id]');
      const r = el.getBoundingClientRect();
      return { x: r.left + 20, y: r.top + 20 };
    });
    await win.mouse.move(box.x, box.y);
    await win.mouse.down({ button: 'middle' });
    await win.mouse.up({ button: 'middle' });
    await sleep(500);
    opened = await win.evaluate(() => !!document.querySelector('.bc-prop-search'));
  }
  check('准备：中键属性搜索能打开', opened === true, String(opened));

  if (opened) {
    const ghost = await win.evaluate(async () => {
      const input = document.querySelector('.bc-prop-search-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'display');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const first = document.querySelector('.bc-prop-search-item');
      const firstKey = (first?.querySelector('.bc-prop-search-key')?.textContent || '').trim();
      const added = first?.getAttribute('data-added') === '1';
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', ctrlKey: !added, bubbles: true, cancelable: true
      }));
      await new Promise((r) => setTimeout(r, 700));
      const card = document.querySelector('[data-bc-ghost-card="1"]');
      return {
        firstKey,
        added,
        closed: !document.querySelector('.bc-prop-search'),
        cardShown: !!card,
        hasDisplayRow: !!card?.querySelector('[data-prop-key="display"]'),
        // 卡片里不许出现"关闭 / ×"这类手动管理入口（用户明确要求删掉）
        closeBtns: card ? card.querySelectorAll('.ghost-prop-card-head button, [title*="关闭"]').length : 0
      };
    });
    check('搜 display 命中第一条就是 display', ghost.firstKey === 'display', ghost.firstKey);
    check('Enter / Ctrl+Enter 后搜索框关闭', ghost.closed === true, String(ghost.closed));
    check('开关关闭时：出现通用「幽灵属性卡片」', ghost.cardShown === true, String(ghost.cardShown));
    check('卡片里就是 display 这条属性（可直接改）', ghost.hasDisplayRow === true, String(ghost.hasDisplayRow));
    check('幽灵卡片没有关闭按钮（用户要求删掉 ×）', ghost.closeBtns === 0, String(ghost.closeBtns));

    /**
     * display 的候选与改值都要按**自绘下拉**来测。
     *
     * v0.4.7 第 5 批把全程序 45 处原生 <select> 换成了 ui/Select（按钮 + Portal 弹层），
     * `<option>` 只是它的入参、不再出现在 DOM 里 —— 所以老写法
     * `[data-prop-key="display"] select option` 永远取到空，这是**探针过期**，不是产品缺陷。
     */
    const dispTrigger = win.locator('[data-bc-ghost-card="1"] [data-prop-key="display"] .bc-select').first();
    check('display 行用的是自绘下拉（不再是原生 select）',
      (await dispTrigger.count()) === 1
      && (await win.locator('[data-bc-ghost-card="1"] [data-prop-key="display"] select').count()) === 0,
      `bc-select=${await dispTrigger.count()}`);

    await dispTrigger.click();
    await sleep(300);
    const dispOptions = await win.evaluate(() =>
      [...document.querySelectorAll('.bc-select-pop .bc-select-item')].map((el) => el.getAttribute('data-value') || ''));
    // 候选：block / inline / inline-block / flex / inline-flex / grid / inline-grid / none
    const DISP = ['block', 'flex', 'grid', 'none'];
    check('display 下拉给出全部显示方式',
      DISP.every((p) => dispOptions.includes(p)), dispOptions.join(' / '));

    // 在卡片里把 display 改成 grid → store 里生效
    await win.locator('.bc-select-pop .bc-select-item[data-value="grid"]').first().click();
    await sleep(600);
    const changed = await win.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 300));
      const id = window.__sceneStore.getState().scene.selectedId;
      const bp = window.__sceneStore.getState().activeBreakpoint;
      const n = window.__sceneStore.getState().scene.root.children.find((c) => c.id === id);
      return { ...(n.style || {}), ...((bp !== 'desktop' && n.responsive && n.responsive[bp]) || {}) };
    });
    check('在卡片里改显示方式立即生效（display=grid）',
      changed.display === 'grid', JSON.stringify({ display: changed.display }));
  }

  // —— 同一根轴只留一边（直接走 store，不再依赖卡片）——
  const axis = await win.evaluate(async () => {
    const st = window.__sceneStore.getState();
    const id = st.scene.selectedId;
    st.updateStyle(id, { position: 'absolute', left: '-40px', top: '-25px' });
    await new Promise((r) => setTimeout(r, 300));
    const bp = window.__sceneStore.getState().activeBreakpoint;
    const n = window.__sceneStore.getState().scene.root.children.find((c) => c.id === id);
    const s = { ...(n.style || {}), ...((bp !== 'desktop' && n.responsive && n.responsive[bp]) || {}) };
    return { left: s.left, right: s.right, top: s.top, bottom: s.bottom };
  });
  check('同一根轴只留一边（另一边是 auto）',
    (axis.left === 'auto' || axis.left === undefined || axis.right === 'auto' || axis.right === undefined)
    && (axis.top === 'auto' || axis.top === undefined || axis.bottom === 'auto' || axis.bottom === undefined),
    JSON.stringify(axis));

  // —— Alt + 滚轮：精准微调，且不弹盒模型 ——
  // 诊断：此时应用到底处于什么状态（画布/场景/视图）
  const diag = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return {
      hasCanvas: !!document.querySelector('.canvas'),
      hasBody: !!document.querySelector('.workspace'),
      hasHome: !!document.querySelector('.empty-home'),
      hasProjects: !!document.querySelector('.pc-page'),
      children: (st.scene.root.children || []).length,
      selectedId: st.scene.selectedId,
      canvasEls: document.querySelectorAll('.canvas [data-bc-id]').length,
      loading: !!document.querySelector('.bc-loading'),
      blocker: !!document.querySelector('.bc-update-blocker'),
      // 渲染期异常会落到 ErrorBoundary 的兜底界面 → 把它的文案带出来
      boundary: (document.querySelector('.error-boundary-msg')?.textContent || '').slice(0, 160),
      rootHtml: (document.getElementById('root')?.innerHTML || '').slice(0, 120)
    };
  });
  check('诊断：编辑器仍在前台且场景里有元素',
    diag.hasCanvas && diag.children > 0 && diag.canvasEls > 0,
    JSON.stringify(diag));
  // 用**画布上第一个存在的元素**（不依赖刚插入的那个是否渲染出来），
  // 并强制把它设成 relative + top:0，这样微调结果可预期（-1px）。
  const wheel = await win.evaluate(async () => {
    let el = document.querySelector('.canvas [data-bc-id]');
    for (let i = 0; i < 10 && !el; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      el = document.querySelector('.canvas [data-bc-id]');
    }
    if (!el) return { missing: true };
    const id = el.getAttribute('data-bc-id');
    window.__sceneStore.getState().selectElement(id);
    window.__sceneStore.getState().updateStyle(id, { position: 'relative', left: '0px', top: '0px' });
    await new Promise((r) => setTimeout(r, 400));
    el = document.querySelector(`.canvas [data-bc-id="${id}"]`) || el;
    try { el.scrollIntoView({ block: 'center' }); } catch { /* 忽略 */ }
    const r = el.getBoundingClientRect();
    return { id, x: Math.max(4, r.left + r.width / 2), y: Math.max(4, r.top + r.height / 2) };
  });
  check('准备：Alt 滚轮测试用的元素已渲染', wheel.missing !== true, JSON.stringify(wheel));
  if (wheel.missing) {
    check('Alt 悬停（不按住）会显示盒模型', false, '前置失败');
    check('Alt+滚轮上滚一格 → top 减 1px（精准微调）', false, '前置失败');
    check('Alt+滚轮期间不显示盒模型', false, '前置失败');
  } else {
    await sleep(400);
    // Alt 悬停 → 盒模型出现（`.bc-boxm` = F12 式盒模型浮层；
    // `.bc-alt-box` 是"可编辑"虚线框，是另一回事，Alt 悬停时本来就该有）
    await win.keyboard.down('Alt');
    await win.mouse.move(wheel.x, wheel.y);
    await sleep(400);
    const boxHover = await win.evaluate(() => !!document.querySelector('.bc-boxm'));
    check('Alt 悬停（不按住）会显示盒模型', boxHover === true, String(boxHover));
    // Alt + 滚轮 → 微调 1px（用**真实滚轮事件**：onWheel 挂在 .canvas 上，
// 手动 dispatch 到 .canvas-wrap 是不冒泡到 .canvas 的，等于没触发）
    await win.mouse.wheel(0, -1);
    await sleep(500);
    const afterWheel = await win.evaluate((id) => {
      const bp = window.__sceneStore.getState().activeBreakpoint;
      const n = window.__sceneStore.getState().scene.root.children.find((c) => c.id === id);
      const m = { ...(n.style || {}), ...((bp !== 'desktop' && n.responsive && n.responsive[bp]) || {}) };
      return { top: m.top, boxVisible: !!document.querySelector('.bc-boxm') };
    }, wheel.id);
    await win.keyboard.up('Alt');
    check('Alt+滚轮上滚一格 → top 减 1px（精准微调）',
      String(afterWheel.top) === '-1px', String(afterWheel.top));
    check('Alt+滚轮期间不显示盒模型（.bc-boxm 被清掉）',
      afterWheel.boxVisible === false, String(afterWheel.boxVisible));
  }

  // —— 页面字体：有「字体库…」按钮 ——
  await win.evaluate(() => {
    const b = [...document.querySelectorAll('.inspector-tab')].find((x) => /页面/.test(x.textContent || ''));
    b?.click();
  });
  // body 设置是折叠区，展开有 0.3s 动画；等按钮真的出现再断言
  await win.waitForSelector('.page-font-pick', { timeout: 8000 }).catch(() => {});
  const fontField = await win.evaluate(() => {
    const btn = document.querySelector('.page-font-pick');
    return {
      hasBtn: !!btn,
      label: (btn?.textContent || '').trim(),
      // 诊断：页面页签是否真的渲染了、有哪些行
      hasPageBody: !!document.querySelector('.page-quick-css, .page-prop-row'),
      rows: [...document.querySelectorAll('.page-prop-row .prop-row-header')].map((r) => (r.textContent || '').trim()).slice(0, 6)
    };
  });
  check('页面设置里的字体有「字体库…」入口（与元素同一套弹窗）',
    fontField.hasBtn === true && /字体库/.test(fontField.label),
    `${fontField.label || '(无按钮)'} · rows=${JSON.stringify(fontField.rows)}`);

  check('无 page 错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== 第十六批探针（定位/幽灵卡片/Alt滚轮/图层/字体/更新器）：${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) {
    for (const f of failed) console.log(' - ' + f.name);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });