import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

// BlockCanvas · 预加载层 (Preload)
// 向渲染进程安全注入原生能力与便携数据区中枢

contextBridge.exposeInMainWorld('bc', {
  /**
   * v0.4.5 第 12 批：是否"安静启动"（自动化脚本/探针/截图）。
   *
   * 安静模式下窗口是**不可激活**的（Windows: WS_EX_NOACTIVATE），所以
   * `document.hasFocus()` 永远是 false。渲染层里凡是拿"有没有焦点"当信号的地方
   * （目前只有动画总督的"窗口不可见就暂停"）都必须先看这个开关，
   * 否则会误判成"用户切走了"，把装饰动画一直冻住。
   */
  quietLaunch: process.env['BC_NO_FOCUS'] === '1',

  /**
   * v0.4.7 第 18 批：是不是"无人值守导出"（探针用的两个自动化出口）。
   *
   * 渲染层需要知道这件事：导出前那句「要不要导出素材文件」是三选一弹窗，
   * 无人值守时没人点它 → 探针会一直卡在等 `.bc-confirm`。
   * 所以自动化出口一旦设了，就直接用工程里记住的素材策略，不弹这个问。
   */
  autoExport: Boolean(process.env['BC_AUTO_EXPORT_PATH'] || process.env['BC_AUTO_EXPORT_DIR']),

  // 导出与网页管理
  exportHTML: (html: string, defaultName?: string) =>
    ipcRenderer.invoke('export:html', html, defaultName),
  exportHTMLWithProject: (html: string, scene: unknown, defaultName?: string, projectName?: string) =>
    ipcRenderer.invoke('export:html-with-project', html, scene, defaultName, projectName),
  /**
   * v0.4.5：导出为网站文件夹（按导出位置重算相对路径；是一条任务）。
   * v0.4.7 第 18 批：payload 多了 `site`（网站结构：素材目录/是否按类型分/要不要带素材）
   * 与 `clean`（覆盖旧导出）。页面 `path` 现在允许子目录。
   * v0.4.7 第 20 批：多了 `files`（结构里的 css / js / 空文件夹，主进程照它建文件/建目录）。
   * 本层只是转发，不改写任何字段 —— 但类型要写全，否则渲染层与 IPC 的契约会漂。
   */
  exportSite: (payload: {
    html: string; scene: unknown; projectName?: string; projectPath?: string;
    pages?: { id?: string; path: string; html: string }[];
    site?: Partial<import('../shared/siteMap').SiteConfig>;
    files?: import('../shared/siteMap').SiteFile[];
    clean?: boolean;
    previousFiles?: string[];
  }) =>
    ipcRenderer.invoke('export:site', payload),
  /** v0.4.5：这个工程上次导出到哪（按钮/提示上显示用） */
  exportLastDir: (key: string) => ipcRenderer.invoke('export:last-dir', key),
  /** v0.4.7 第 18 批：只选一个文件夹（网站结构面板的「绑定文件夹」，不触发导出） */
  pickExportDir: (opts?: { title?: string; defaultPath?: string }) =>
    ipcRenderer.invoke('export:pick-dir', opts),
  /** v0.4.8：切换导出文件夹时按工程里的清单清理旧文件夹的导出文件 */
  cleanExportFiles: (payload: { dir?: string; files?: string[] }) =>
    ipcRenderer.invoke('export:clean-files', payload),
  previewOpen: (html: string) =>
    ipcRenderer.invoke('preview:open', html),
  /** v0.4.7 第 23 批：多页预览 —— 读已导出文件夹（本机静态服务器 + 系统浏览器） */
  previewMultiPage: (payload: { dir: string; pagePath: string }) =>
    ipcRenderer.invoke('preview:multi-page', payload),

  // 项目工程管理 (.bcproj)
  listProjects: () =>
    ipcRenderer.invoke('project:list'),
  /** v0.4.5：把外部工程从列表里移除（不动磁盘文件） */
  forgetExternalProject: (filePath: string) =>
    ipcRenderer.invoke('project:forget-external', filePath),
  /** v0.4.5：抢救损坏的工程文件（只读） */
  salvageProject: (filePath: string) =>
    ipcRenderer.invoke('project:salvage', filePath),
  /** v0.4.5：更新日志（路径 + 尾部内容），用于排障 */
  updateLogPath: () => ipcRenderer.invoke('update:log-path'),
  updateLogTail: (maxLines = 200) => ipcRenderer.invoke('update:log-tail', maxLines),
  /** v0.4.5：素材库 */
  listAssets: () => ipcRenderer.invoke('assets:list'),
  importAssets: () => ipcRenderer.invoke('assets:import'),
  /** v0.4.7 第 21 批：把已知路径收进素材库（首页背景 / 媒体属性选完文件后调） */
  importAssetPath: (filePath: string) => ipcRenderer.invoke('assets:import-path', filePath),
  /** v0.4.7 第 6 轮：HTML 逆向导入 —— 选单个 HTML 文件 / 读外部资源 / 存 base64 素材 */
  pickHtmlFile: (filePath?: string) => ipcRenderer.invoke('html:pick', filePath),
  fetchHtmlResource: (url: string, as: 'text' | 'binary' = 'binary', charset?: string) =>
    ipcRenderer.invoke('html:fetch-resource', url, as, charset),
  saveAssetBase64: (payload: { base64: string; mime?: string; ext?: string; name?: string }) =>
    ipcRenderer.invoke('assets:save-b64', payload),
  /** v0.4.7 第 23 批（方案 R）：注册项目素材来源（file / html-inline / url / global），不复制字节 */
  registerAssetSources: (list: unknown, ctx?: { projectDir?: string; exportDir?: string; projectPath?: string }) =>
    ipcRenderer.invoke('assets:register-sources', list, ctx),
  hashAssetBase64: (base64: string) => ipcRenderer.invoke('assets:hash-b64', base64),
  revealAssetSource: (name: string) => ipcRenderer.invoke('assets:reveal-source', name),
  assetSourceStatus: (names: string[]) => ipcRenderer.invoke('assets:source-status', names),
  pickAssetSource: (opts?: { title?: string }) => ipcRenderer.invoke('assets:pick-source', opts),
  relocateAssetSource: (payload: { name: string; path: string }) => ipcRenderer.invoke('assets:relocate-source', payload),
  pickProjectFiles: () => ipcRenderer.invoke('assets:pick-project-files'),
  // v0.4.7 第 23 批收尾：项目库卡片缩略图（隐藏窗口渲染网页顶部）
  getProjectThumb: (filePath: string) => ipcRenderer.invoke('project:thumb-get', filePath),
  projectThumbSource: (filePath: string) => ipcRenderer.invoke('project:thumb-source', filePath),
  makeProjectThumb: (payload: { filePath: string; html: string }) => ipcRenderer.invoke('project:thumb-render', payload),
  saveProject: (projectData: { name?: string; scene: unknown; meta?: unknown; history?: unknown }, saveAs = false, customPath?: string) =>
    ipcRenderer.invoke('project:save', projectData, saveAs, customPath),
  openProjectFile: (customPath?: string) =>
    ipcRenderer.invoke('project:open-file', customPath),
  deleteProject: (fileName: string, projectName?: string) =>
    ipcRenderer.invoke('project:delete', fileName, projectName),
  /** 重命名工程文件（只改磁盘文件名，不改容器内的项目名） */
  renameProject: (oldFileName: string, newName: string) =>
    ipcRenderer.invoke('project:rename', oldFileName, newName),

  // 自动备份与灾难恢复
  saveBackupSnapshot: (scene: unknown, projectName?: string, isAuto = true) =>
    ipcRenderer.invoke('backup:save-snapshot', scene, projectName, isAuto),
  getAutosaveBackup: (projectName?: string) =>
    ipcRenderer.invoke('backup:get-autosave', projectName),
  listBackups: (projectName?: string) =>
    ipcRenderer.invoke('backup:list', projectName),
  clearBackups: () =>
    ipcRenderer.invoke('backup:clear-all'),

  // 整站备份 .bcbak（v0.4.7 第 7 批）：导出整个 data 的可迁移子集，网页版同格式
  backupExportAll: (opts: { includeSnapshots?: boolean; includePreferences?: boolean; preferences?: Record<string, string> }) =>
    ipcRenderer.invoke('backup:export-all', opts),
  /** 选文件 + 只读清单（主进程留 token，导入时用） */
  /** 选文件 + 只读清单（主进程留 token，导入时用）。
   *  v0.4.7 第 13 批：可以直传一个路径（双击 .bcbak 文件走这里，跳过选文件框）。 */
  backupInspect: (filePath?: string) =>
    ipcRenderer.invoke('backup:inspect', filePath),
  /** 按冲突策略执行导入 */
  backupImport: (payload: { token: string; mode: 'overwrite' | 'skip' | 'keep' }) =>
    ipcRenderer.invoke('backup:import', payload),

  // 会话记忆 Session (类似 Notepad 原地自愈恢复)
  getSession: () =>
    ipcRenderer.invoke('session:get'),
  setSession: (sessionData: unknown) =>
    ipcRenderer.invoke('session:set', sessionData),

  // 便携数据区与配置
  getDataPaths: () =>
    ipcRenderer.invoke('data:get-paths'),
  getStorageStats: () =>
    ipcRenderer.invoke('data:get-storage-stats'),
  // 分类占用明细（统计与清理同源）
  getStorageBreakdown: () =>
    ipcRenderer.invoke('data:get-storage-breakdown'),
  clearStorageCategory: (id: string) =>
    ipcRenderer.invoke('data:clear-category', id),
  clearAllCleanable: () =>
    ipcRenderer.invoke('data:clear-all-cleanable'),
  clearAppCache: () =>
    ipcRenderer.invoke('data:clear-cache'),
  clearOrphanBackups: () =>
    ipcRenderer.invoke('data:clear-orphan-backups'),
  /** 预算兜底（L4）：下载目录保留最近 1 个 + 30 天过期清理；临时区预览只留最近 5 个 */
  enforceStorageBudgets: () =>
    ipcRenderer.invoke('data:enforce-budgets'),
  openDataPath: (target: string) =>
    ipcRenderer.invoke('data:open-path', target),
  /** v0.4.7 第 13 批：.bcproj / .bcbak 的文件关联（便携版自己写 HKCU） */
  assocStatus: () => ipcRenderer.invoke('assoc:status'),
  assocRegister: () => ipcRenderer.invoke('assoc:register'),
  assocUnregister: () => ipcRenderer.invoke('assoc:unregister'),
  getAppConfig: () =>
    ipcRenderer.invoke('cfg:get'),
  setAppConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('cfg:set', patch),

  // 自动更新
  checkUpdate: () =>
    ipcRenderer.invoke('update:check'),
  /** 发起更新（后台任务）：先把包下下来，下完自动解压 / 替换 / 重启 */
  applyUpdate: (assetUrl: string, fileName: string, version: string, tag: string) =>
    ipcRenderer.invoke('update:apply', assetUrl, fileName, version, tag),
  getLocalVersion: () =>
    ipcRenderer.invoke('update:get-version'),
  /** 单独下载某个发行版资产到 data/downloads/（更新中心「下载 zip」）—— 同样是后台任务 */
  downloadReleaseAsset: (assetUrl: string, fileName: string, tag?: string, title?: string) =>
    ipcRenderer.invoke('update:download-asset', assetUrl, fileName, tag, title),
  /** 阶段展示文案（version.json → package.json.bcStage） */
  getAppStage: () =>
    ipcRenderer.invoke('app:get-stage'),

  // ============ 后台任务（下载 / 更新）============
  /** 当前全部任务（新的在前） */
  listTasks: () => ipcRenderer.invoke('task:list'),
  pauseTask: (id: string) => ipcRenderer.invoke('task:pause', id),
  resumeTask: (id: string) => ipcRenderer.invoke('task:resume', id),
  cancelTask: (id: string) => ipcRenderer.invoke('task:cancel', id),
  dismissTask: (id: string) => ipcRenderer.invoke('task:dismiss', id),
  /** 在文件管理器里定位到这个任务下好的文件 */
  revealTask: (id: string) => ipcRenderer.invoke('task:reveal', id),
  /** 打开 / 定位任意路径（文件 → 定位，目录 → 打开） */
  revealPath: (p: string) => ipcRenderer.invoke('shell:reveal', p),
  /** 用系统默认浏览器打开外链（只放行 http/https） */
  openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url),
  /** 任务列表变化推送（返回取消监听的函数） */
  onTasksChanged: (cb: (tasks: unknown) => void) => {
    const h = (_e: unknown, t: unknown) => cb(t);
    ipcRenderer.on('task:changed', h);
    return () => { ipcRenderer.removeListener('task:changed', h); };
  },

  // ============ 帮助文档 ============
  /** 开发态实时读盘；打包版返回 ok:false（渲染层用构建时内联的那份） */
  getReadme: () => ipcRenderer.invoke('help:get-readme'),
  /** 按 key 读三份文档之一：'intro' | 'manual' | 'history'（打包版 ok:false → 用内联份） */
  getDoc: (key: 'intro' | 'manual' | 'history') => ipcRenderer.invoke('help:get-doc', key),
  /** 开发态返回仓库根目录（帮助页里相对图片要用它拼绝对路径） */
  getAppRoot: () => ipcRenderer.invoke('help:get-root'),

  /** 兼容旧调用：更新进度（v0.4.4 起进度统一走 task:changed，这里仅保留签名） */
  onUpdateProgress: (cb: (p: { msg: string; pct?: number }) => void) => {
    const h = (_e: unknown, p: { msg: string; pct?: number }) => cb(p);
    ipcRenderer.on('update:progress', h);
    return () => { ipcRenderer.removeListener('update:progress', h); };
  },

  // 扩展与插件系统
  scanExtensions: () =>
    ipcRenderer.invoke('ext:scan'),
  readTemplate: (resourceId: string, templateId: string) =>
    ipcRenderer.invoke('ext:read-template', resourceId, templateId),
  getPluginSource: (id: string) =>
    ipcRenderer.invoke('plg:get-source', id),
  openExtensionsDir: () =>
    ipcRenderer.invoke('ext:open-dir'),
  setExtensionEnabled: (kind: 'plugins' | 'resources', id: string, enabled: boolean) =>
    ipcRenderer.invoke('ext:set-enabled', kind, id, enabled),
  deleteExtension: (kind: 'plugins' | 'resources', id: string) =>
    ipcRenderer.invoke('ext:delete', kind, id),
  importExtensionFolder: (kind: 'plugins' | 'resources') =>
    ipcRenderer.invoke('ext:import-folder', kind),
  importJsonTemplate: () =>
    ipcRenderer.invoke('ext:import-json'),
  importExtensionZip: (kind: 'plugins' | 'resources') =>
    ipcRenderer.invoke('ext:import-zip', kind),
  exportResource: (id: string, format: 'folder' | 'zip') =>
    ipcRenderer.invoke('ext:export-resource', id, format),
  createResourcePackage: (meta: { id?: string; name?: string; version?: string; author?: string; description?: string }) =>
    ipcRenderer.invoke('ext:create-package', meta),
  exportTemplateSingle: (tree: unknown, defaultName?: string) =>
    ipcRenderer.invoke('tpl:export-single', tree, defaultName),
  exportTemplatePackage: (
    tree: unknown,
    meta: { id?: string; name?: string; version?: string; author?: string; description?: string },
    format: 'folder' | 'zip'
  ) =>
    ipcRenderer.invoke('tpl:export-package', tree, meta, format),

  // 原生事件与辅助
  onMenu: (channel: string, cb: () => void) => {
    const listener = (_e: IpcRendererEvent) => cb();
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  /**
   * v0.4.5：系统层要求打开某个 .bcproj（双击文件 / 第二个实例 / macOS open-file）。
   * 主进程会把绝对路径发过来，渲染进程负责真正打开它。
   */
  onOpenProjectPath: (cb: (path: string) => void) => {
    const listener = (_e: IpcRendererEvent, p: string) => cb(String(p || ''));
    ipcRenderer.on('bc:open-project-path', listener);
    return () => ipcRenderer.removeListener('bc:open-project-path', listener);
  },
  /** v0.4.7 第 13 批：双击 .bcbak 文件 → 渲染进程打开「导入整站备份」弹窗 */
  onOpenBackupPath: (cb: (path: string) => void) => {
    const listener = (_e: IpcRendererEvent, p: string) => cb(String(p || ''));
    ipcRenderer.on('bc:open-backup-path', listener);
    return () => ipcRenderer.removeListener('bc:open-backup-path', listener);
  },
  /** v0.4.7 第 13 批：启动时"系统让我打开哪个文件"的待办槽，按 kind 分别取（互不抢） */
  takePendingOsOpen: (kind?: 'project' | 'backup') => ipcRenderer.invoke('os:take-pending-open', kind),
  /** v0.4.5：启动加载页的真实进度（主进程在解包素材等步骤里逐条播报） */
  onLoadProgress: (cb: (p: { id: string; label: string; percent: number }) => void) => {
    const listener = (_e: IpcRendererEvent, p: { id: string; label: string; percent: number }) => cb(p);
    ipcRenderer.on('bc:load-progress', listener);
    return () => ipcRenderer.removeListener('bc:load-progress', listener);
  },
  setNativeTheme: (source: 'dark' | 'light' | 'system') =>
    ipcRenderer.send('theme:set-source', source),
  /**
   * v0.4.6（R6-9）：竖屏验收 —— 一键把窗口设成手机尺寸（412×915 / 390×844 / 360×800）。
   * 竖屏 Windows 显示器就是现成的手机验收台，但手动拖窗口很难精确到这个尺寸。
   */
  setAcceptanceSize: (preset: 'android' | 'iphone' | 'compact' | 'reset') =>
    ipcRenderer.invoke('win:set-acceptance-size', preset),
  pickImageSrc: (mode?: 'abs' | 'rel') =>
    ipcRenderer.invoke('img:pick-src', mode),
  /**
   * v0.4.6（R6-18）：媒体编码探测。
   * 挂 `<video>` 之前先问一句"这个编码现在能解吗"—— 解不了就根本不挂，
   * 从根上避免 Chromium 原生解码器反复报 `Unsupported pixel format: -1`。
   * 返回 result='unknown' 时（读不出来）**应当照常播放**，不要误杀。
   */
  probeMediaCodec: (filePath: string) =>
    ipcRenderer.invoke('media:probe-codec', filePath),
  /** 首页背景：选择图片 / 视频文件（返回绝对路径） */
  pickMediaSrc: (kind: 'image' | 'video' | 'audio') =>
    ipcRenderer.invoke('media:pick-src', kind),
  /**
   * v0.4.7 第 8 批：把场景里的容器内引用 `bc-img://asset/<name>` 解析成能直接加载的地址。
   * 桌面端什么都不用做 —— bc-img:// 由主进程协议服务，原样返回即可；
   * 网页端的等价实现在 adapter/browser.ts（读 IndexedDB 生成 objectURL）。
   */
  assetSrc: async (ref: string) => String(ref ?? ''),
  /** v0.4.7 第 8 批：素材面板右键删除（只删素材库里的文件与缩略图） */
  deleteAsset: (name: string) => ipcRenderer.invoke('assets:delete', name),
  /** v0.4.7 第 9 批：图片压缩（质量 85% JPG + 最长边 4000 以内），嵌进工程前用 */
  compressAsset: (name: string, opts?: { quality?: number; maxSide?: number }) =>
    ipcRenderer.invoke('assets:compress', name, opts),

  // ============ v0.4.6：自绘窗口标题栏 ============
  //
  // 窗口是 frame:false，系统那条"整条主题色"的标题栏已经没有了。
  // 下面这几条是渲染层那条自绘栏唯一的原生通道：
  //   · winControl  最小化 / 最大化切换 / 关闭
  //   · winState    当前是不是最大化（决定按钮图标与描边样式）
  //   · onWinState  主进程主动推（双击标题栏、Win+↑、拖到屏幕顶端都算最大化）
  //   · accentColor 系统强调色 —— 用户要的"窗口描边用我设的主题色"就是这条
  //   · menuPopup   自绘栏点「文件/编辑/…」时按 id 弹原生子菜单
  winControl: (action: 'minimize' | 'maximize-toggle' | 'close') =>
    ipcRenderer.invoke(
      action === 'minimize' ? 'win:minimize' : action === 'maximize-toggle' ? 'win:maximize-toggle' : 'win:close'
    ),
  winState: () => ipcRenderer.invoke('win:state'),
  onWinState: (cb: (s: { maximized: boolean; fullscreen: boolean }) => void) => {
    const listener = (_e: IpcRendererEvent, s: { maximized: boolean; fullscreen: boolean }) => cb(s);
    ipcRenderer.on('bc:win-state', listener);
    return () => ipcRenderer.removeListener('bc:win-state', listener);
  },
  accentColor: () => ipcRenderer.invoke('win:accent'),
  menuPopup: (id: string, x: number, y: number) => ipcRenderer.invoke('menu:popup', id, x, y),
  /**
   * v0.4.7 第 14 批：菜单改自绘 DOM 后，桌面端独有的动作（缩放/开发者工具/全屏/重载/退出/
   * 打开数据目录）走这一条。命令名由主进程白名单校验，渲染层发不了任意动作。
   */
  menuCommand: (cmd: string) => ipcRenderer.invoke('menu:command', cmd)
});
