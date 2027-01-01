// Web 版探针用的最小 Electron 壳（R6-12）
//
// 它**故意什么预加载都不挂**：
//   · 没有 preload → `window.bc` 不存在 → 渲染层走 adapter/browser.ts；
//   · contextIsolation 关掉 → 探针能直接读 window.__sceneStore 做断言；
//   · 只 loadFile 那个构建出来的单文件 HTML。
//
// 于是它就是"一台没有 preload 的浏览器"，正好用来验证网页版真的能跑
// （比 Playwright 自带的 chromium 更贴近实际，也省掉 130MB 下载）。
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const fs = require('fs');

const target = process.argv[process.argv.length - 1];

app.disableHardwareAcceleration();

/**
 * ⚠ v0.4.7 第 13 批：**每次用干净的 userData**。
 *
 * 以前不设这个，壳会把 IndexedDB 落到 Electron 默认的 appData 目录里一直攒着。
 * 攒坏之后每次启动都报 `UnknownError: Internal error`（会话恢复失败 + 保存工程失败），
 * 看起来像"网页版坏了"，其实是这条探针自己的配置库烂了 —— 这种红最浪费时间。
 */
const profile = path.join(app.getPath('temp'), 'bc-web-shell-profile');
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* 被占用就沿用 */ }
try { fs.mkdirSync(profile, { recursive: true }); } catch { /* 忽略 */ }
app.setPath('userData', profile);

app.whenReady().then(() => {
  /**
   * 关键：把这个壳的下载目录固定成临时目录，并把每次下载记下来。
   *
   * 浏览器版的"导出"就是 `<a download>` 触发下载 —— 在真实浏览器里用户会看到下载栏，
   * 但在无头/壳环境里如果不拦一下，文件会默默落到默认目录，探针也就无从断言。
   * 这里记到 `global.__bcDownloads`，供探针读取。
   */
  const dlDir = path.join(app.getPath('temp'), 'bc-web-shell-downloads');
  global.__bcDownloads = [];
  session.defaultSession.on('will-download', (_e, item) => {
    const name = item.getFilename();
    const full = path.join(dlDir, name);
    item.setSavePath(full);
    global.__bcDownloads.push({ name, path: full, state: 'started' });
    item.once('done', (_ev, state) => {
      const rec = global.__bcDownloads.find((d) => d.path === full);
      if (rec) rec.state = state;
    });
  });

  /**
   * v0.4.7 第 21 批：**网页版宿主窗口也要后台静默**。
   * 以前这里写死 show:true —— 这是唯一一个不认 BC_NO_FOCUS 的窗口，
   * 每次跑 web 探针都会在用户屏幕正中弹出来并抢走焦点（用户："还是有抢我焦点的脚本"）。
   * 与 src/main/main.ts 的安静模式同一套做法：先不显示 → showInactive() → 移出屏幕 → 不进任务栏，
   * 并关掉后台节流让 rAF / 截图照常（不能最小化 / 隐藏，否则渲染被节流）。
   */
  const quiet = process.env.BC_NO_FOCUS === '1';
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    ...(quiet ? { show: false, skipTaskbar: true } : { show: true }),
    webPreferences: {
      // 关键：不挂 preload！这就是"浏览器宿主"的前提
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      ...(quiet ? { backgroundThrottling: false } : {})
    }
  });
  if (quiet) {
    const park = () => {
      if (win.isDestroyed()) return;
      try {
        if (!win.isVisible()) win.showInactive();
        win.setPosition(-32000, -32000, false);
        win.setSkipTaskbar(true);
      } catch { /* 忽略 */ }
    };
    win.once('ready-to-show', park);
    win.webContents.once('did-finish-load', () => {
      setTimeout(park, 0);
      setTimeout(park, 500);
    });
  }
  win.loadFile(target);
});

app.on('window-all-closed', () => app.quit());
