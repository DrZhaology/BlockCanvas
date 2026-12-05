# 整站备份格式 `.bcbak`（方案分析，尚未实现）

> 起因：网页版目前只能"导出全部工程 → 一个 JSON"。JSON 装不下素材二进制，也表达不了
> `data/` 里的目录结构；而桌面端本来就有 `data/`（projects / backups / config / session …）。
> 用户要的是：**一种两端共用、相当于"导出整个 data"的格式**。
>
> 本文只做分析与设计，不动代码。

---

## 一、先看清楚"要备份的东西"有哪些

| 类别 | 桌面端位置 | 网页端位置 | 要不要进备份 |
| --- | --- | --- | --- |
| 工程本体 | `data/projects/*.bcproj`（ZIP：manifest + scene + assets） | IndexedDB `projects` | **要**（核心） |
| 历史快照 | `data/backups/<工程>/*.bcproj` | IndexedDB `kv` 的 autosave | 可选（体积大，默认不打包） |
| 素材库 | 工程内 `assets/` + 缓存 `data/cache/assets/` | IndexedDB `assets` | **要**（工程内那份；缓存可重建，不打包） |
| 应用配置 | `data/config.json` | IndexedDB `kv: app-config` | **要** |
| 界面偏好 | Electron 存在 config.json / 少量 localStorage | localStorage `bc-*` | **要**（`bc-*` 全量） |
| 会话（标签/上次打开） | `data/session.json` | IndexedDB `kv: session` | 可选 |
| 扩展 / 主题 | `extensions/` | 无（网页版不支持） | 可选（桌面端才有） |
| 缓存 / 日志 / 临时 | `data/cache`、`data/logs`、`data/tmp`、`.update` | — | **不要**（可再生，且会污染体积） |

**结论**：备份的语义应该是"**可迁移的用户数据**"，而不是"整个程序运行目录"。
所以是 `data` 的一个**子集 + 一份清单**，不是无脑打包目录。

---

## 二、为什么不继续用 JSON

1. **素材是二进制**：Base64 进 JSON 会 +33% 体积，且大文件会让浏览器拒下载（内存翻倍）；
2. **工程已经是 ZIP**（`.bcproj` 内部有 `scene.json` + `assets/`）：再塞进 JSON 等于二次编码；
3. 解析要**全量读进内存**，10 个工程 × 若干 MB 素材就会卡死标签页；
4. 无法"只解出其中一个工程"——而恢复时往往只想拿回一个。

所以格式定为 **ZIP 容器**（和 `.bcproj`、`.docx` 同一思路，浏览器、主进程都能处理）。

---

## 三、格式定义（v1 草案）

扩展名：**`.bcbak`**（BlockCanvas Backup）。本质是 ZIP，只是改了后缀，双击能被程序认领。

```text
my-site-2026-12-05.bcbak (zip)
├─ manifest.json          ← 必须是第一个条目（和 .bcproj 一致，只读它就能预览内容）
├─ projects/
│   ├─ 首页工程.bcproj     ← 原样拷贝，不再嵌套改造
│   └─ 宣传页.bcproj
├─ assets/                ← **全局素材库**（网页端的 assets store；桌面端 data/cache/assets 的可迁移部分）
│   └─ <sha1>.png
├─ config/
│   ├─ app.json           ← data/config.json 或 kv:app-config
│   └─ preferences.json   ← 结构化保存的 localStorage `bc-*`（键值对，不做文本协商）
├─ session.json           ← 可选：标签清单 + 活动标签（不含撤销栈）
└─ extensions/            ← 可选：桌面端插件与主题（网页端忽略）
```

`manifest.json`：

```jsonc
{
  "format": "BlockCanvas-Backup",
  "schemaVersion": 1,
  "createdAt": "2026-12-05T08:00:00.000Z",
  "createdBy": { "app": "BlockCanvas", "version": "0.4.7", "host": "web" | "electron" },
  "counts": { "projects": 2, "assets": 37, "extensions": 0 },
  "bytes": { "total": 12345678 },
  "sections": { "projects": "projects/", "assets": "assets/", "config": "config/" },
  "checksums": { "projects/首页工程.bcproj": "sha1…", "assets/<sha1>.png": "sha1…" },
  "notes": "不含历史快照与缓存；素材二进制见 assets/"
}
```

设计约束（沿用 `.bcproj` 的既有经验）：

- **未知条目原样保留**：老版本程序导入新备份时，不认识的 section 直接跳过但**不丢**；
- **只增不减的 `schemaVersion`**：1 = 本草案；将来加"历史快照""主题包"就升到 2，读侧做迁移；
- **清单先行**：只读 `manifest.json` 就能在导入前显示"这个备份里有几个工程、多大、谁导的"；
- **校验**：每个条目 sha1 + 总大小；导入时逐条校验，坏一条只跳过那一条（不是整包失败）。

---

## 四、两端怎么共用（关键：只写一份逻辑）

和 `.bcproj` 一样，把"怎么拼/怎么拆"做成**纯逻辑 + 各自的 IO 适配**：

```
src/shared/backup.ts          ← 新增：纯函数
  buildBackupEntries(input): ZipEntry[]      // 输入结构化数据，输出要写进 zip 的条目
  readBackupManifest(bytes)                  // 只读清单（预览用）
  planImport(manifest, existing): Plan       // 冲突检测/合并策略（不落盘）
src/main/ipc/backup.ts        ← 桌面端：读 data/、写 .bcbak 到磁盘、导入
src/adapter/browser.ts 的 backup* 方法       ← 网页端：读 IndexedDB、下载 .bcbak、上传导入
```

两端**同一个 `manifest.json` 形状**、同一套校验、同一套冲突策略 —— 这样才能做到
"网页版导出的备份，拖到桌面版里能恢复"，反之亦然。

### 导出放置方式

| 宿主 | 导出 | 导入 |
| --- | --- | --- |
| 桌面端 | 写 `xxx.bcbak` 到用户选的目录（也可选"导出为文件夹"，便于手改） | 文件选择框选 `.bcbak` |
| 网页端 | 生成 Blob 后 `<a download>` 下载（浏览器唯一可行路径） | `<input type=file>` 读 ArrayBuffer → 同一套解析 |

### 导入时的冲突策略（三选一，给用户看清单）

1. **覆盖**同名工程（默认推荐，符合"恢复备份"的直觉）；
2. **跳过**已存在的（只补新增的）；
3. **并存**：同名工程自动改名 `xxx (1).bcproj` / 改工程名，两个都留。

导入是**事务性**的：先在内存里把整包校验完、生成 `Plan`，用户确认后才写；写失败要能回滚
（桌面端用"先写临时目录再替换"，网页端用"一个 IndexedDB 事务"）。

---

## 五、与现有能力的关系

- **`.bcproj` 不动**：它仍然是"单个工程"的交换格式；`.bcbak` 是"整站/整机"的打包。
- **网页版"导出备份 JSON"下线**：改成 `.bcbak`，并保留"导出当前工程为 .bcproj"（已有）。
- **信任边界**：导入 `.bcbak` 等于"把别人的工程放进自己的库"，必须逐个工程走一遍
  既有的工程校验（`readProject`），坏工程进"待修复"，不能因为"包是好的"就放行。
- **体积**：素材按内容 sha1 命名（现有做法），同一个素材多工程引用只存一份 —— 备份里也是。

---

## 六、实施顺序（建议）

1. `src/shared/backup.ts` + 单测（拼/拆/校验/冲突 plan，纯逻辑，秒级）；
2. 桌面端 `backup:export` / `backup:import` IPC + 设置页入口（"存储与自动备份"一节里）；
3. 网页端接同一套逻辑（下载/上传），把"网页版数据"里的 JSON 备份换掉；
4. 探针：造两种宿主各一份备份，交叉导入一次（桌面导 → 网页导 → 再导回桌面）。

> 需要用户拍板的三点：① 备份里**要不要带历史快照**（默认不带，体积差 5~10 倍）；
> ② 扩展/主题默认带不带（默认带，只要用户在桌面端勾选）；③ 默认文件名格式
> （建议 `BlockCanvas-备份-YYYY-MM-DD.bcbak`）。