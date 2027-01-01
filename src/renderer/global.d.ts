// BlockCanvas 渲染进程向主进程暴露的 API（由 preload 注入）

import type { BgTask } from '@lib/taskTypes';
import type { BackupManifest, BackupImportResult, ImportMode } from '@shared/backup';

export interface ProjectFileInfo {
  fileName: string;
  filePath: string;
  name: string;
  size: number;
  updatedAt: string;
  elementCount?: number;
  previewText?: string;
  backupCount?: number;
  /** v0.4.5：来自 data/projects 以外（从别处导入/打开的工程） */
  external?: boolean;
  /** v0.4.5：登记过但磁盘上已经不在（被移动/删除） */
  missing?: boolean;
  /** v0.4.5：项目类型 —— page 网页项目 / site 网站项目（多页，下一轮）/ external 外部项目 / missing 文件已丢失 */
  kind?: 'page' | 'site' | 'external' | 'missing';
  /** v0.4.5：页面数（多页工程 > 1；现在恒为 1，为下一轮多页管理预留） */
  pageCount?: number;
}

export interface DataPathsInfo {
  dataRoot: string;
  userDataDir: string;
  extDir: string;
  projectsDir: string;
  backupsDir: string;
}

export interface StorageStatsInfo {
  cacheSize: number;
  backupsSize: number;
  projectsSize: number;
  extensionsSize: number;
  totalSize: number;
  orphanBackupsCount: number;
}

/** 存储分类（统计与清理同源，口径互斥可加和） */
export type StorageCategoryId =
  | 'chromiumCache' | 'temp' | 'downloads'
  | 'userState' | 'projects' | 'backups' | 'extensions' | 'other';

export interface StorageCategoryInfo {
  id: StorageCategoryId;
  label: string;
  bytes: number;
  cleanable: boolean;
  hint: string;
}

export interface StorageBreakdownInfo {
  dataRoot: string;
  dataTotal: number;
  tempTotal: number;
  systemTempBytes: number;
  grandTotal: number;
  categories: StorageCategoryInfo[];
  orphanBackupsCount: number;
}

declare global {
  interface ScanResult {
    plugins: {
      id: string; name: string; version: string; author: string; description: string; enabled: boolean; error: string | null;
      /** v0.4.6（R6-22）：插件接口声明 —— 只有这两项会过 IPC，用于裁剪插件能力 */
      manifest?: { apiVersion?: string; permissions?: string[] };
    }[];
    resources: {
      id: string; name: string; version: string; author: string; description: string;
      categories?: { id: string; name: string; description: string }[];
      templates: { id: string; name: string; description: string; category?: string }[];
      enabled: boolean; error: string | null;
    }[];
    errors: string[];
  }
  interface Window {
    bc: {
      // ── v0.4.6：自绘窗口标题栏（网页版没有窗口概念 → 全部可选，缺了就不画那几个按钮）──
      /** 最小化 / 最大化切换 / 关闭 */
      winControl?: (action: 'minimize' | 'maximize-toggle' | 'close') => Promise<{ ok: boolean; maximized?: boolean }>;
      /** 当前窗口状态（是否最大化） */
      winState?: () => Promise<{ ok: boolean; maximized: boolean; focused: boolean }>;
      /** 主进程主动推窗口状态（双击标题栏 / Win+↑ 也会触发） */
      onWinState?: (cb: (s: { maximized: boolean; fullscreen: boolean }) => void) => () => void;
      /** 系统强调色（"我设置的主题色"）—— 取不到返回 null，界面回退到 --accent */
      accentColor?: () => Promise<{ ok: boolean; color: string | null }>;
      /** 旧通道：按 id 弹原生子菜单（v0.4.7 第 14 批菜单已改自绘 DOM，仅保留兼容） */
      menuPopup?: (id: string, x: number, y: number) => Promise<{ ok: boolean; error?: string }>;
      /**
       * v0.4.7 第 14 批：桌面端菜单里"只有主进程做得到"的条目。
       * 命令白名单见 main/ipc/system.ts（zoom-in / fullscreen / devtools / reload / quit / open-*-dir…）。
       */
      menuCommand?: (cmd: string) => Promise<{ ok: boolean; error?: string; level?: number; fullscreen?: boolean }>;
      // 导出与网页管理
      exportHTML: (html: string, defaultName?: string) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
      exportHTMLWithProject: (html: string, scene: unknown, defaultName?: string, projectName?: string) => Promise<{ ok: boolean; htmlPath?: string; projectPath?: string; error?: string; canceled?: boolean }>;
      /**
       * v0.4.5：导出为"网站文件夹"（index.html + assets/），按导出位置重算相对路径。
       * 这是一条主进程任务，进度可在工具栏「任务」里看到。
       */
      exportSite: (payload: {
        html: string;
        scene: unknown;
        projectName?: string;
        projectPath?: string;
        /**
         * v0.4.7 第 4 批（多页工程）：逐页导出的 HTML 列表。
         * 不传 = 单页（行为和以前一样）；传了 = 每页写一个 html 文件，素材只拷一份。
         * v0.4.7 第 18 批：`path` 允许子目录（`pages/about.html`），`id` 供主进程回写用。
         */
        pages?: { id?: string; path: string; html: string }[];
        /** v0.4.7 第 18 批：网站结构（素材目录 / 是否按类型分 / 要不要带素材文件） */
        site?: Partial<import('../shared/siteMap').SiteConfig>;
        /**
         * v0.4.7 第 20 批：结构里的 css / js / 空文件夹。
         * 桌面端照它建文件 / 建目录并记进 `.bc-site.json`；网页端把它们写进 zip
         * （`dir/` 空条目 = 目录，css/js 写空文本条目）—— 两边解出来的结构一致。
         */
        files?: import('../shared/siteMap').SiteFile[];
        /** v0.4.7 第 18 批：覆盖旧导出（只删上次清单里的文件，默认 true） */
        clean?: boolean;
        /** v0.4.8：上次导出清单（存在工程 scene.site.lastExportFiles 里） */
        previousFiles?: string[];
      }) => Promise<{
        ok: boolean;
        outDir?: string;
        htmlPath?: string;
        /** 多页导出时实际写出的所有 html 路径 */
        files?: string[];
        /** v0.4.8：本次写出的相对路径清单（渲染层存回工程，不再写 .bc-site.json） */
        manifestFiles?: string[];
        copied?: number;
        crossDrive?: number;
        /** v0.4.7 第 18 批：清理掉的旧文件数 / 内联成 data URI 的素材数 */
        cleaned?: number;
        inlined?: number;
        error?: string;
        canceled?: boolean;
      }>;
      /** 取某个工程上次导出的目录（没有就返回默认目录） */
      exportLastDir: (key: string) => Promise<string>;
      /**
       * v0.4.7 第 18 批：只选一个文件夹（网站结构面板的「绑定文件夹」，不触发导出）。
       * 网页版没有文件系统 → 这个键不存在，界面据此隐藏"绑定文件夹"入口。
       */
      pickExportDir?: (opts?: { title?: string; defaultPath?: string }) =>
        Promise<{ ok: boolean; dir?: string; canceled?: boolean; error?: string }>;
      /** v0.4.8：按清单清理旧导出文件夹里的导出文件（切文件夹用） */
      cleanExportFiles?: (payload: { dir?: string; files?: string[] }) =>
        Promise<{ ok: boolean; cleaned?: number; error?: string }>;
      previewOpen: (html: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      /** v0.4.7 第 23 批：多页预览 —— 只读已导出文件夹；本机起静态服务器后系统浏览器打开 */
      previewMultiPage?: (payload: { dir: string; pagePath: string }) => Promise<{ ok: boolean; url?: string; port?: number; error?: string }>;

      // 项目工程管理 (.bcproj)
      listProjects: () => Promise<ProjectFileInfo[]>;
      /** v0.4.5：把外部工程从列表移除（不动磁盘文件） */
      forgetExternalProject: (filePath: string) => Promise<boolean>;
      /** v0.4.5：抢救损坏的工程文件（只读，返回能救出来的场景） */
      salvageProject: (filePath: string) => Promise<{
        ok: boolean;
        scene?: unknown;
        name?: string;
        notes: string[];
        error?: string;
      }>;
      /** v0.4.5：更新日志路径（排障用） */
      updateLogPath: () => Promise<string>;
      /** v0.4.5：读更新日志尾部若干行 */
      updateLogTail: (maxLines?: number) => Promise<string>;
      /** v0.4.5：素材库列表（图片会带缩略图地址，避免首屏解码全尺寸原图） */
      listAssets: () => Promise<Array<{
        name: string;
        /** v0.4.7 第 15 批：导入时的原始文件名（给人看的那一列；旧素材没有元数据时回落成 name） */
        originalName?: string;
        /** 显示名 = 原始文件名，同名不同内容用「名字 (2)」区分 */
        displayName?: string;
        url: string;
        thumbUrl?: string | null;
        bytes: number;
        mtime: string;
        kind: 'image' | 'video' | 'audio' | 'other';
        /** v0.4.7 第 23 批收尾：全局素材零复制 —— file=用户源文件，legacy=旧版缓存副本 */
        sourceKind?: 'file' | 'legacy';
        sourcePath?: string;
        missing?: boolean;
      }>>;
      /** v0.4.5：导入素材到库（弹文件选择框） */
      importAssets: () => Promise<{
        ok: boolean;
        canceled?: boolean;
        items?: Array<{ name: string; originalName?: string; displayName?: string; url: string; thumbUrl?: string | null; bytes: number; mtime: string; kind: 'image' | 'video' | 'audio' | 'other' }>;
      }>;
      /** v0.4.7 第 21 批：把一个已知路径的文件收进素材库（返回与机器无关的容器内引用） */
      importAssetPath: (filePath: string) => Promise<{
        ok: boolean;
        error?: string;
        item?: { name: string; originalName?: string; displayName?: string; url: string; bytes: number; mtime: string; kind: 'image' | 'video' | 'audio' | 'other' };
      }>;
      /** v0.4.7 第 6 轮：选单个 HTML 文件并读成文本（不传路径时弹系统文件框） */
      pickHtmlFile: (filePath?: string) => Promise<{
        ok: boolean; canceled?: boolean; error?: string;
        path?: string; name?: string; html?: string; baseUrl?: string; charset?: string;
      }>;
      /** v0.4.7 第 6 轮：读取外部 CSS/JS/图片/字体（file:// 直接读，http(s) 走主进程 net.fetch） */
      fetchHtmlResource: (url: string, as?: 'text' | 'binary', charset?: string) => Promise<{
        ok: boolean; error?: string; status?: number; finalUrl?: string;
        text?: string; base64?: string; mime?: string; contentType?: string; bytes?: number;
      }>;
      /** v0.4.7 第 6 轮：把一段 base64 存进素材缓存（HTML 导入的内嵌/外链资源） */
      saveAssetBase64: (payload: { base64: string; mime?: string; ext?: string; name?: string }) => Promise<{
        ok: boolean; error?: string;
        item?: { name: string; originalName?: string; displayName?: string; url: string; bytes: number; mtime: string; kind: 'image' | 'video' | 'audio' | 'other' };
      }>;
      /** v0.4.7 第 23 批（方案 R）：注册项目素材来源（file / html-inline / url / global） */
      registerAssetSources?: (list: unknown, ctx?: { projectDir?: string; exportDir?: string; projectPath?: string }) => Promise<{ ok: boolean; count?: number }>;
      hashAssetBase64?: (base64: string) => Promise<{ ok: boolean; hash?: string; error?: string }>;
      revealAssetSource?: (name: string) => Promise<{ ok: boolean; path?: string; kind?: string; error?: string }>;
      assetSourceStatus?: (names: string[]) => Promise<{ ok: boolean; items: Array<{ name: string; ok: boolean; sourceKind?: string; resolvedPath?: string; recoveredFrom?: 'search' | 'export'; missing?: boolean; frozen?: boolean }> }>;
      pickAssetSource?: (opts?: { title?: string }) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>;
      relocateAssetSource?: (payload: { name: string; path: string }) => Promise<{ ok: boolean; path?: string; kind?: string; error?: string }>;
      pickProjectFiles?: () => Promise<{ ok: boolean; canceled?: boolean; items?: Array<{ name: string; originalName: string; originalPath: string; hash: string; bytes: number; mtime: string; kind: 'image' | 'video' | 'audio' | 'other'; url: string; mime: string }> }>;
      getProjectThumb?: (filePath: string) => Promise<{ ok: boolean; dataUrl?: string }>;
      projectThumbSource?: (filePath: string) => Promise<{ ok: boolean; scene?: any; name?: string; error?: string }>;
      makeProjectThumb?: (payload: { filePath: string; html: string }) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
      saveProject: (projectData: { name?: string; scene: unknown; meta?: unknown; history?: { past?: unknown[]; future?: unknown[] } }, saveAs?: boolean, customPath?: string) => Promise<{ ok: boolean; path?: string; name?: string; error?: string; canceled?: boolean }>;
      openProjectFile: (customPath?: string) => Promise<{ ok: boolean; project?: any; path?: string; error?: string; canceled?: boolean; container?: string; history?: { past?: any[]; future?: any[] } }>;
      deleteProject: (fileName: string, projectName?: string) => Promise<{ ok: boolean; error?: string }>;
      renameProject: (oldFileName: string, newName: string) => Promise<{ ok: boolean; fileName?: string; path?: string; error?: string }>;

      // 自动备份与灾难恢复
      saveBackupSnapshot: (scene: unknown, projectName?: string, isAuto?: boolean) => Promise<{ ok: boolean; timestamp?: string; error?: string }>;
      getAutosaveBackup: (projectName?: string) => Promise<{ ok: boolean; autosave?: any; updatedAt?: string; elementCount?: number }>;
      listBackups: (projectName?: string) => Promise<ProjectFileInfo[]>;
      clearBackups: () => Promise<{ ok: boolean; error?: string }>;

      // ============ 整站备份 .bcbak（v0.4.7 第 7 批，两端同格式）============
      /**
       * 把整个数据区打成 .bcbak：全部工程 + 应用配置 + 界面偏好。
       * 历史快照默认不带（includeSnapshots 打开后才完整写入全部快照）。
       * 桌面端弹保存框写磁盘；网页端直接下载。
       */
      backupExportAll: (opts: {
        includeSnapshots?: boolean;
        includePreferences?: boolean;
        /** localStorage 里的 bc-* 键值（只有渲染层读得到） */
        preferences?: Record<string, string>;
      }) => Promise<{
        ok: boolean;
        canceled?: boolean;
        path?: string;
        fileName?: string;
        bytes?: number;
        counts?: { projects: number; snapshots: number; assets: number; preferences: number; sessionTabs: number };
        error?: string;
      }>;
      /** 选一个 .bcbak 并只解析清单（不落盘），返回 token 供导入。
       *  传 path 时直接读那个文件（双击 .bcbak 文件关联用），不弹对话框。 */
      backupInspect: (filePath?: string) => Promise<{
        ok: boolean;
        canceled?: boolean;
        token?: string;
        fileName?: string;
        bytes?: number;
        manifest?: BackupManifest;
        unknownSections?: string[];
        conflicts?: string[];
        error?: string;
      }>;
      /** 按冲突策略执行导入（覆盖 / 跳过 / 并存） */
      backupImport: (payload: { token: string; mode: ImportMode }) => Promise<BackupImportResult>;

      // 会话记忆 Session (类似 Notepad 原地自愈恢复)
      getSession: () => Promise<{ activeTabId: string | null; tabs: any[]; updatedAt: string } | null>;
      setSession: (sessionData: { activeTabId: string | null; tabs: any[] }) => Promise<boolean>;

      // 便携数据区与配置
      getDataPaths: () => Promise<DataPathsInfo>;
      getStorageStats: () => Promise<StorageStatsInfo>;
      getStorageBreakdown: () => Promise<StorageBreakdownInfo>;
      clearStorageCategory: (id: StorageCategoryId) => Promise<{ ok: boolean; freedBytes: number; error?: string }>;
      clearAllCleanable: () => Promise<{ ok: boolean; freedBytes: number }>;
      clearAppCache: () => Promise<{ ok: boolean; freedBytes: number }>;
      clearOrphanBackups: () => Promise<{ ok: boolean; cleanedCount: number; freedBytes: number }>;
      /** 预算兜底（L4）：下载目录 + 临时区上限 */
      enforceStorageBudgets: () => Promise<{ removed: number; freedBytes: number; detail: { downloadsRemoved: number; previewsRemoved: number; tmpEvicted: number } }>;
      openDataPath: (target: string) => Promise<string | undefined>;
      /** v0.4.7 第 13 批：.bcproj / .bcbak 的文件关联（便携版没有安装器，得自己写 HKCU） */
      assocStatus: () => Promise<{
        supported: boolean;
        bcprojCommand: string;
        bcbakCommand: string;
        isOurs: boolean;
        exePath: string;
        note?: string;
      }>;
      assocRegister: () => Promise<{
        ok: boolean;
        error?: string;
        status: { supported: boolean; bcprojCommand: string; bcbakCommand: string; isOurs: boolean; exePath: string; note?: string };
      }>;
      assocUnregister: () => Promise<{ supported: boolean; bcprojCommand: string; bcbakCommand: string; isOurs: boolean; exePath: string; note?: string }>;
      getAppConfig: () => Promise<Record<string, any>>;
      setAppConfig: (patch: Record<string, unknown>) => Promise<Record<string, any>>;

      // 自动更新（v0.4.3：软件内更新页面 + 多镜像回退）
      checkUpdate: () => Promise<{
        ok: boolean;
        isDev?: boolean;
        error?: string;
        localVersion?: string;
        hasUpdate?: boolean;
        platform?: string;
        /** 实际命中的读取镜像名 */
        source?: string;
        /** 读取 / 下载的镜像尝试顺序（用于界面提示） */
        mirrors?: { read: string[]; download: string[] };
        /** 展示列表：全部更新项 + 当前版本 + 往前 5 个历史版本（最新在前） */
        entries?: Array<{
          tag: string;
          version: string;
          name: string;
          publishedAt: string;
          prerelease: boolean;
          body: string;
          assets: { name: string; browser_download_url: string; size: number }[];
          updateable: boolean;
          isCurrent: boolean;
          asset: { url: string; name: string; size: number } | null;
        }>;
        /** 最新的可更新版本 */
        latest?: {
          tag: string;
          version: string;
          name: string;
          publishedAt: string;
          prerelease: boolean;
          asset: { url: string; name: string; size: number } | null;
        } | null;
      }>;
      applyUpdate: (assetUrl: string, fileName: string, version: string, tag: string) => Promise<{ ok: boolean; error?: string; taskId?: string }>;
      onUpdateProgress: (cb: (p: { msg: string; pct?: number }) => void) => () => void;
      getLocalVersion: () => Promise<string>;
      /** 阶段展示文案（version.json → package.json.bcStage） */
      getAppStage: () => Promise<string>;
      /** 单独下载发行版资产到 data/downloads/（不替换程序）—— 后台任务 */
      downloadReleaseAsset: (assetUrl: string, fileName: string, tag?: string, title?: string) => Promise<{ ok: boolean; path?: string; error?: string; taskId?: string }>;

      // ============ 后台任务（下载 / 更新，v0.4.4）============
      listTasks: () => Promise<BgTask[]>;
      pauseTask: (id: string) => Promise<BgTask[]>;
      resumeTask: (id: string) => Promise<BgTask[]>;
      cancelTask: (id: string) => Promise<BgTask[]>;
      dismissTask: (id: string) => Promise<BgTask[]>;
      revealTask: (id: string) => Promise<{ ok: boolean; error?: string }>;
      revealPath: (p: string) => Promise<{ ok: boolean; error?: string }>;
      /** 用系统默认浏览器打开外链（只放行 http/https） */
      openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
      onTasksChanged: (cb: (tasks: BgTask[]) => void) => () => void;

      // ============ 帮助文档（README.md）============
      getReadme: () => Promise<{ ok: boolean; text?: string; path?: string; source?: string; bundled?: boolean }>;
      getDoc: (key: 'intro' | 'manual' | 'history') => Promise<{ ok: boolean; text?: string; path?: string; source?: string; bundled?: boolean; error?: string }>;
      getAppRoot: () => Promise<string>;

      // 扩展与插件
      scanExtensions: () => Promise<ScanResult>;
      readTemplate: (resourceId: string, templateId: string) => Promise<{ ok: boolean; template?: any; error?: string }>;
      getPluginSource: (id: string) => Promise<{ ok: boolean; source?: string; error?: string }>;
      openExtensionsDir: () => Promise<{ ok: boolean; error?: string }>;
      setExtensionEnabled: (kind: 'plugins' | 'resources', id: string, enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
      deleteExtension: (kind: 'plugins' | 'resources', id: string) => Promise<{ ok: boolean; error?: string }>;
      importExtensionFolder: (kind: 'plugins' | 'resources') => Promise<{ ok: boolean; id?: string; name?: string; error?: string; canceled?: boolean }>;
      importJsonTemplate: () => Promise<{ ok: boolean; id?: string; tplId?: string; name?: string; error?: string; canceled?: boolean }>;
      importExtensionZip: (kind: 'plugins' | 'resources') => Promise<{ ok: boolean; id?: string; name?: string; error?: string; canceled?: boolean }>;
      exportResource: (id: string, format: 'folder' | 'zip') => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
      createResourcePackage: (meta: { id?: string; name?: string; version?: string; author?: string; description?: string }) => Promise<{ ok: boolean; id?: string; path?: string; error?: string }>;
      exportTemplateSingle: (tree: unknown, defaultName?: string) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
      exportTemplatePackage: (
        tree: unknown,
        meta: { id?: string; name?: string; version?: string; author?: string; description?: string },
        format: 'folder' | 'zip'
      ) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;

      onMenu: (channel: string, cb: () => void) => () => void;
      /** v0.4.5：安静启动模式（自动化脚本）—— 此时窗口不可激活，document.hasFocus() 恒为 false */
      quietLaunch: boolean;
      /**
       * v0.4.7 第 18 批：是不是"无人值守导出"（BC_AUTO_EXPORT_PATH / BC_AUTO_EXPORT_DIR）。
       * 为 true 时导出流程不再弹"要不要导出素材文件"的三选一（没人点，探针会卡住）。
       * 网页版恒为 false。
       */
      autoExport?: boolean;
      /** v0.4.5：系统层要求打开某个 .bcproj（双击文件 / 第二个实例 / macOS open-file） */
      onOpenProjectPath: (cb: (path: string) => void) => () => void;
      /** v0.4.7 第 13 批：系统让本程序打开某个 .bcbak（双击文件关联 / 第二个实例） */
      onOpenBackupPath: (cb: (path: string) => void) => () => void;
      /** v0.4.7 第 13 批：启动时攒下的"要打开哪个文件"，按 kind 取一次即清空（两边互不抢） */
      takePendingOsOpen: (kind?: 'project' | 'backup') => Promise<{ project: string | null; backup: string | null }>;
      /** v0.4.5：启动加载页的真实进度（主进程逐条播报） */
      onLoadProgress: (cb: (p: { id: string; label: string; percent: number }) => void) => () => void;
      setNativeTheme: (source: 'dark' | 'light' | 'system') => void;
      /**
       * v0.4.6（R6-9）：竖屏验收 —— 一键把窗口设成手机尺寸。
       * preset: android 412×915 / iphone 390×844 / compact 360×800 / reset 1280×800。
       * 返回**实际**得到的尺寸（窗口管理器可能修正），用它对账。
       */
      setAcceptanceSize: (preset: 'android' | 'iphone' | 'compact' | 'reset') => Promise<{
        ok: boolean; width?: number; height?: number;
        requested?: { width: number; height: number }; error?: string;
      }>;
      pickImageSrc: (mode?: 'abs' | 'rel') => Promise<{ ok: boolean; path?: string; absPath?: string; error?: string; canceled?: boolean }>;
      /**
       * v0.4.6（R6-18）：媒体编码探测。
       *   result = 'supported'   → 容器头里的编码当前能解
       *   result = 'unsupported' → 明确解不了（HEVC / 杜比视界 / 10bit AVC…），别挂 <video>
       *   result = 'unknown'     → 读不出来 → **照常尝试播放**（绝不因为探测失败就误杀）
       */
      probeMediaCodec: (filePath: string) => Promise<{
        ok: boolean;
        result: 'supported' | 'unsupported' | 'unknown';
        codecs: string[];
        advice?: string;
        error?: string;
      }>;
      /** 首页背景用：选择图片 / 视频文件（返回绝对路径，渲染层用 bc-img:// 显示） */
      pickMediaSrc: (kind: 'image' | 'video' | 'audio') => Promise<{ ok: boolean; path?: string; absPath?: string; error?: string; canceled?: boolean }>;
      /**
       * v0.4.7 第 8 批：把场景里的容器内引用 `bc-img://asset/<name>` 解析成当前宿主能直接加载的地址。
       * 桌面端由 bc-img:// 协议服务 → **原样返回**；网页端查素材库生成 objectURL（同名只建一次，
       * 库里没有这个素材时返回空串 —— 调用方应当"先不挂 src"而不是挂一个空地址）。
       */
      assetSrc: (ref: string) => Promise<string>;
      /**
       * v0.4.7 第 8 批：素材面板右键删除。
       * 只删素材库里的文件与其缩略图；引用它的元素由渲染层先清空（可撤销）。
       */
      deleteAsset: (name: string) => Promise<{ ok: boolean; error?: string }>;
      /**
       * v0.4.7 第 9 批：把一张大图压小（质量 85% JPG，最长边压到 maxSide 以内、保持宽高比）。
       * 结果是**新素材**（原名 + -c85.jpg），原文件不动；桌面端与网页端都要实现。
       */
      compressAsset: (name: string, opts?: { quality?: number; maxSide?: number }) => Promise<{
        ok: boolean;
        name?: string;
        bytes?: number;
        before?: number;
        width?: number;
        height?: number;
        quality?: number;
        downscaled?: boolean;
        error?: string;
      }>;
    };
    __sceneStore?: any;
  }
}
export {};
