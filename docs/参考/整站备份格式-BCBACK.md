# 整站备份格式 `.bcbak`（v1，已实现）

> 用户原话：「网页端直接导出 json 我觉得不太好，能不能新开发一种格式，能导出整个
> BlockCanvas 的配置，相当于导出整个 data，网页端和桌面端共用。」
>
> 本文既是**格式定义**，也是**实现说明**：包里到底装什么、两端怎么共用、导入怎么处理冲突、
> 以及哪些东西刻意不装（以及为什么）。

---

## 一、先看清楚"要备份的东西"有哪些

| 类别 | 桌面端位置 | 网页端位置 | 进不进备份 |
| --- | --- | --- | --- |
| 工程本体 | `data/projects/*.bcproj`（ZIP：manifest + scene + assets） | IndexedDB `projects`（场景对象） | **进**（核心） |
| 历史快照 | `data/backups/<工程>/snapshot-*.bcproj` | IndexedDB `kv` 的 `backup:*` | **可选**（默认不带，开关打开才写） |
| 素材库 | 工程内 `assets/`（sha1 命名）+ 缓存 `data/cache/assets/` | IndexedDB `assets`（原文件 Blob） | 网页端**进**；桌面端只进工程内的那份（见下） |
| 应用配置 | `data/config.json` | IndexedDB `kv: app-config` | **进** |
| 界面偏好 | localStorage 的 `bc-*` | 同左 | **进** |
| 会话（标签/草稿） | `data/session.json` | IndexedDB `kv: session` | **不进**（运行态，见第五节） |
| 扩展 / 主题 | `extensions/` | 无 | **不进**（本轮由用户拍板：网页端扩展还没敲定） |
| 缓存 / 日志 / 临时 | `data/cache`、`data/logs`、`data/tmp`、`.update` | — | **不进**（可再生成） |

**结论**：备份的语义是"**可迁移的用户数据**"，而不是"整个程序运行目录"。
所以是 `data` 的一个**子集 + 一份清单**。

---

## 二、为什么是 ZIP 而不是 JSON

1. **素材是二进制**：Base64 进 JSON 会 +33% 体积，大文件还会让浏览器拒下载（内存翻倍）；
2. **桌面端的工程已经是 ZIP**（`.bcproj` 里有 `scene.json` + `assets/`）：再塞进 JSON 等于二次编码；
3. 解析要**全量读进内存**，10 个工程 × 若干 MB 素材就会卡死标签页；
4. 无法"只解出其中一个工程"——而恢复时往往只想拿回一个。

所以格式定为 **ZIP 容器**（和 `.bcproj`、`.docx` 同一思路，浏览器与主进程都能处理）。

---

## 三、包内结构（v1）

```text
BlockCanvas-备份-2026-12-05.bcbak   (zip)
├─ manifest.json                 ← 必须是第一个条目
├─ config/
│   ├─ app.json                  ← 应用配置（两端各自的 app config）
│   └─ preferences.json          ← localStorage 里全部 bc-* 键值（JSON 对象）
├─ projects/
│   ├─ 首页工程.bcproj            ← 桌面端：原样拷贝（素材已在容器里）
│   └─ 宣传页.json                ← 网页端：场景 + meta（没有素材容器可言）
├─ assets/
│   └─ <原文件名>                 ← 网页端素材库的原始字节（桌面端这一节为空）
└─ snapshots/                    ← 只有打开"包含历史快照"才有
    └─ <工程名>/<ISO时间戳>.json   ← { timestamp, project, scene }
```

`manifest.json`：

```jsonc
{
  "format": "BlockCanvas-Backup",
  "schemaVersion": 1,
  "createdAt": "2026-12-05T10:15:25.657Z",
  "createdBy": { "app": "BlockCanvas", "version": "0.4.7", "host": "electron" },
  "options": { "includeSnapshots": false, "includePreferences": true },
  "counts": { "projects": 2, "snapshots": 0, "assets": 0, "preferences": 15 },
  "bytes": { "total": 12345, "projects": 12000, "snapshots": 0, "assets": 0 },
  "projects": [
    { "path": "projects/首页工程.bcproj", "name": "首页工程",
      "fileName": "首页工程.bcproj", "container": "zip",
      "bytes": 6000, "updatedAt": "2026-12-05T09:00:00.000Z", "pageCount": 1 }
  ],
  "snapshots": [],
  "assets": [],
  "notes": "不含缓存、日志与临时文件；不含历史快照（导出时可勾选全量）"
}
```

### 设计约束（都已在代码里守住）

- **清单先行**：`manifest.json` 永远第一个写 —— 只读它就能在导入前显示"几个工程、多大、谁导的"，
  不用解压全部内容（`zipEntriesMeta` / `zipReadEntries` 只读中央目录）。
- **只增不减的 `schemaVersion`**：1 = 本版。读侧遇到**比自己新**的版本会明确拒绝，
  而不是"读一半"（`parseManifest()` 返回"这个备份来自更新版本的 BlockCanvas"）。
- **未知条目原样保留、如实报出**：导入时遇到 `themes/`、`extensions/` 这种本版本不认识的顶层目录，
  会跳过并写进结果的 `unknownSections`，不会让整次导入失败，也不会静默丢弃。
- **完整性**：v1 不写逐条 sha1 —— ZIP 自带 CRC32（两端读侧都校验），工程本身再过一遍
  `readProject()` 的 schema 校验。`manifest.checksums` 字段给将来预留。

---

## 四、两端怎么共用（只写一份逻辑）

```
src/shared/backup.ts        ← 纯逻辑：清单构造/解析、命名、冲突 plan、偏好收集（54 条单测）
src/main/ipc/backup.ts      ← 桌面端：读 data/、选保存位置、事务性导入
src/adapter/browser.ts      ← 网页端：读 IndexedDB、下载 Blob、<input file> 导入
src/renderer/components/BackupPanel.tsx ← 两端共用的面板（设置页里的那张卡）
```

两端**同一个清单形状、同一套校验、同一套冲突策略**，所以能互导：

| 宿主 | 导出 | 导入 |
| --- | --- | --- |
| 桌面端 | 选目录写 `xxx.bcbak` | 选 `.bcbak` 文件 |
| 网页端 | 生成 Blob 后 `<a download>` 下载 | `<input type=file>` 读 ArrayBuffer → 同一套解析 |

### 导入的冲突策略（三选一）

1. **覆盖同名工程**（`overwrite`，默认）—— 符合"恢复备份"的直觉；
2. **只导入缺少的**（`skip`）—— 已存在的原样保留；
3. **两个都留**（`keep`）—— 同名自动改名 `名字 (1).bcproj`，两份都在。

### 导入是事务性的

- 桌面端：每个工程先写到临时目录（`runtimeTempDir()/bcbak-<ts>/`），用 `readProject()` 验过，
  才 `rename` 进 `data/projects/`；坏一个只跳过它自己，其余照常。
- 网页端：一个 IndexedDB 事务里写工程记录；素材按名字查重后跳过。
- **工程文件名统一落到 `.bcproj`**：网页端备份里是 `.json`，但两端工程库都只认 `.bcproj`
  （桌面端按扩展名扫目录，网页端保存时也是 `名字.bcproj`）——
  照搬 `.json` 会"导入成功但列表里看不见"，所以 `importFileName()` 统一转换。

---

## 五、刻意不装的东西（以及为什么）

| 不装 | 原因 |
| --- | --- |
| 历史快照（默认） | 体积差 5~10 倍；用户拍板"默认不带，加一个按钮开启后完整写入" |
| 桌面端素材缓存 `data/cache/assets` | 它是"打开工程时从容器里解出来的缓存"（sha1 命名），每次打开都会重建 → 打包只会让备份翻几倍 |
| 扩展 / 主题 | 用户拍板：网页端扩展形态还没敲定，等两端统一后再加（格式里 `extensions/` 的位置留着） |
| 会话 `session.json` | 会话是运行态（当前开着哪些标签、草稿）。导入时替换它等于"把你正在做的事换掉"，风险大于收益。备份只保证**数据**，不保证**现场** |
| 缓存 / 日志 / 临时 | 可再生，且会污染体积 |

---

## 六、已知限制

1. **网页版工程的图片引用是 `blob:` 地址**，不在库里持久化 —— 从桌面版导入到网页版的工程，
   结构 / 样式 / 页面都在，但图片要重新插入。这是网页版素材链路本身的历史遗留（素材面板改造时会一起解决）。
2. **快照从网页端 → 桌面端**会恢复成普通快照（`snapshot-<时间>.bcproj`），
   不会以 `autosave.bcproj` 身份恢复 —— 避免下次启动突然弹"发现崩溃草稿"。
3. 桌面端快照导出时按「工程 + 时间戳」去重：`saveProjectSnapshotFile()` 一次写
   `autosave.bcproj` 与 `snapshot-*.bcproj` 两份，两份内容完全一样，去重后一个快照只进包一次。

---

## 七、验证

```powershell
node tests/unit/backup.test.mjs        # 55 条：清单/命名/冲突 plan/偏好/未知目录
node tests/e2e/probe-v047-backup.mjs   # 58 条：桌面端导出→结构→导入→三种策略→快照
node tests/e2e/probe-web.mjs           # 41 条：网页端面板 + 导出 .bcbak + 导入回来
```

自动化探针没法点原生保存/打开框，所以主进程留了两个出口（与 `BC_AUTO_EXPORT_PATH` 同一套约定）：

- `BC_AUTO_BACKUP_PATH`：导出直接写到这个路径；
- `BC_AUTO_BACKUP_OPEN`：导入直接读这个路径。