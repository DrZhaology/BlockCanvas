<p align="center">
  <a href="README.md"><img alt="中文" src="https://img.shields.io/badge/%E4%B8%AD%E6%96%87-switch%20language-6e7781?style=for-the-badge" /></a>
  &nbsp;|&nbsp;
  <a href="README.en.md"><img alt="English (current)" src="https://img.shields.io/badge/English-current-2ea44f?style=for-the-badge" /></a>
</p>
<p align="center">
  <a href="README.md">中文</a> | <strong>English</strong> (current language)
</p>

# BlockCanvas · 积木画布

<p align="center">
  <img src="docs/screenshots/logo.png" alt="BlockCanvas Logo" width="96" height="96" />
</p>

<h1 align="center">BlockCanvas · 积木画布</h1>

<p align="center">
  <strong>A desktop visual editor that lets people who don't write code build professional web pages</strong><br/>
  Drag and drop to design · built-in templates · Scratch-style visual programming planned<br/>
  Exports clean, readable, hand-written-quality HTML / CSS / JS
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" /></a>
  <img alt="Electron 38" src="https://img.shields.io/badge/Electron-38-47848F" />
  <img alt="TypeScript 5.7" src="https://img.shields.io/badge/TypeScript-5.7-3178C6" />
  <img alt="React 18" src="https://img.shields.io/badge/React-18-61DAFB" />
</p>

---

## 📚 Documentation · Start Here

> The detailed documentation is currently written in **Chinese**. The links below point to the Chinese docs; an English documentation summary may be added separately. The in-app Help Center (`F1`) opens the Chinese manual and can switch between the project introduction, the user manual, and the development history.

| Document | What it covers | When to read |
|---|---|---|
| **Project introduction** (this file) | What it is, current features, how to install, build and modify the code | First contact / project overview |
| [**User Manual**](docs/使用手册.md) | Every panel, button, interaction and shortcut | When you are unsure how to use a feature |
| [**Development History**](docs/开发历程.md) | Reverse-chronological iteration log (problem → root cause → solution), latest entry: v0.4.7 batch 23 | Why things are the way they are / what recently landed |
| [**v0.4.5 Release Notes**](docs/v0.4.5-发行说明.md) | Changes, known issues and upgrade advice for the previous version | What changed in v0.4.5 |
| [**v0.4.6 Release Notes**](docs/v0.4.6-发行说明.md) | Architecture refactor, single-file web version and three legacy fixes | What changed in v0.4.6 / how to use the web version |
| [**v0.4.7 Release Notes**](docs/v0.4.7-发行说明.md) | Updater root cause (missing BOM), three historical red probes, packaging mirror (early batches; later batches are in the Development History) | What changed in the early v0.4.7 batches / updater troubleshooting |
| [**Multi-page Projects**](docs/多页工程.md) | Data model, why single-page projects do not write `pages`, page bar, per-page export, site structure, verification | Before touching pages / export / project format |
| [**UI Consistency Spec**](docs/UI-统一规范.md) | Click-target and font-size minimums, button tiers, multi-select, help bubbles, context menus, overlay layers, bottom panel layout, mobile conventions | Before adding any button, menu or hint |
| [**Web Version Guide**](docs/网页版说明.md) | Tech stack, where data lives in the browser, when it can be lost, web-only data management panel | Using the web version / "where did my project go?" |
| [**Embedding Third-party Apps**](docs/嵌入第三方应用.md) | Embedding GeoGebra / video / maps / CodePen with iframes: category → platform presets, canvas/preview/export behavior, licensing and FAQ | Before embedding another site's app |
| [**HTML Import · Compatibility & Design**](docs/HTML逆向导入-兼容性与方案.md) | How much of an existing page can be restored: C mode (keep CSS), HTML/CSS compatibility table, scripts run by default with a toolbar toggle, phased roadmap; section 11 = implemented pipeline and boundaries; section 12 = root-relative path fix and editable original styles | Before working on "web page → editable project" |
| [**Plugin Ecosystem · Controlled Capabilities**](docs/插件生态-高度可控方案.md) | How plugins could safely gain layered capabilities (read/modify scene, add panels, listen to events, controlled network/disk access) | Before trying to give plugins deeper control |
| [**.bcbak Site Backup Format**](docs/整站备份格式-BCBACK.md) | Shared backup container for the web and desktop versions: structure, shared logic, conflict policy, limitations | Before touching backup or import/export |
| [**Stage 4 Wrap-up · Polish Checklist**](docs/阶段4收尾-体验打磨清单.md) | Experience polish worth doing before stage 5 (prioritized) | Choosing what to polish next |
| [**Cache & Temporary File Governance**](docs/缓存与临时文件治理方案.md) | Measured Temp leftovers + a four-layer plan (centralization / lifecycle / startup self-healing / budgets) | Before changing temp or cache behavior |
| [**Tech Choice · Project File Format**](docs/技术选型-工程文件格式.md) | Trade-offs of JSON `.bcproj`, measured size model, candidate format comparison and evolution (compaction → ZIP container → SQLite) | Before changing the project format |
| [**Design Language**](docs/设计语言.md) | UI specification for color / buttons / controls / motion / layout | Before adding new UI |
| [**v0.4.6 Portrait Redesign · Checklist**](docs/v0.4.6-竖屏重做-体验清单.md) | The 13 feedback items for the portrait shell: what changed, how to verify, what is still open | When verifying portrait changes |
| [**Architecture Review & Next Steps**](docs/v0.4.5-架构评估与下一步规划.md) | Code-size review, splitting plan, Android/web roadmap, plugin trade-offs, next-round backlog | Read this first when taking over |
| [**Layout & Input Modes (Architecture Review)**](docs/架构-横竖屏与输入模式.md) | Whether one codebase can support both orientations, why the layout axis (width) and input axis (device capability) are split, progress and six measured widths | Before touching responsive / portrait / touch code |
| [**v0.4.4 Open Items**](docs/v0.4.4-未完成与下一步.md) | Remaining v0.4.4 requests and design trade-offs (historical archive) | Tracing earlier design decisions |
| [**Batch 23 Requirements: Multi-page Preview & Asset Slimming**](docs/需求清单-第23批-多页预览与素材精简.md) | Design and implementation records for Scheme R (zero-copy references + self-healing + freeze), the local multi-page preview server and the import runtime (including remaining boundaries) | Why multi-page preview and zero-copy assets work this way / what is still open |
| [**HTML Import & Plugin Entry Points: Status and Priorities**](docs/HTML逆向与插件入口-现状与优先级.md) | Honest capability matrix for the import pipeline / canvas runtime / assets / test coverage; plugin T0 capabilities, lifecycle bugs, docs drift and P0/P1/P2 recommendations | Before prioritising the next HTML-import or plugin work |
| [**GitHub Releases Multilingual Notes · Feasibility**](docs/GitHub-Releases-多语言发布说明-可行性分析.md) | What Markdown / restricted HTML a Release body supports, why true button switching is impossible, and collapsing/language-badge alternatives | Before writing v0.4.7 or later release notes |
| [**Backlog & Known Issues**](docs/待办与已知问题.md) | Fixed-issue records, performance rules, genuinely open items and known limitations | What is still unfinished |
| [**License Assessment · AGPL**](docs/许可证评估-AGPL.md) | Full assessment of moving from MIT to AGPL-3.0: effects on forks / closed-source / SaaS, files to change, alternatives | Before discussing or changing the license |
| [**Contributor Licensing · CLA / DCO**](docs/贡献者许可-CLA与DCO.md) | Rules needed before accepting external PRs: DCO vs CLA, what to sign, copyable templates, OPC contest checklist | Before accepting code contributions |

---

## 📖 About

BlockCanvas (积木画布) is a **visual static website builder (WYSIWYG)**. Its goal is to give non-programmers a "visual web-page factory": drag out an interface as easily as using a drawing tool, and get hand-written-quality code instead of a pile of `<div>`s.

- 🖱️ Drag and drop to build web interfaces
- 🧩 Built-in template resource packs, inserted with one click
- 🧱 Scratch-style visual programming for interactions is planned
- 📤 Exports clean, semantic, readable HTML + CSS (and later JS)
- 💾 **Portable by design**: projects, snapshots and settings live in the `data/` directory; nothing is written to system AppData or the registry
- 📦 **Project files are ZIP containers**: `.bcproj` is a zip (like `.docx` / `.sketch`) with a separate `manifest.json` and compact `scene.json`. It can be opened by the app, unzipped and inspected by hand, or processed by other tools. A `schemaVersion` migration entry exists, unknown payloads (such as future `blocks/` programs) are preserved, and old JSON projects are upgraded automatically with a `.v1.bak` fallback
- 🧹 **No temp files scattered in system Temp**: the app's own temp files go to `data/tmp/` (only the latest 5 preview pages are kept), and Chromium's runtime temp directory is redirected to `data/tmp/system`
- 🧭 **Unified cross-platform paths**: path logic lives in `src/main/paths.ts` (absolute-path checks, directory containment against zip-slip, local path ⇄ URL/zip entry conversion) with correct Windows / macOS / Linux semantics; the `data/` location adapts automatically (on macOS it never writes inside the `.app` bundle and falls back to a user-level directory when read-only)
- 🔄 **Auto-update**: silently checks GitHub Releases at startup, prompts when an update exists, and can be checked manually in Settings; updates replace only the application files and always keep `data/`
- 🏠 **Home page = browser-style new tab**: with no open tab, startup lands on a home page whose search covers local projects and the three built-in documents (jumping straight to the matching section); recent projects are listed, and the background can be a preset / gradient / image / video, saved as "My backgrounds"
- 🎨 **Unified design language**: emoji in the UI were replaced by 100+ hand-drawn linear SVG icons; copy is concise and icons align to the text baseline
- 🧱 **Single-page / multi-page projects (v0.4.7 development line)**: one project can hold multiple pages (a small website) with a page card bar, a full-screen Site Structure view, per-page export and local multi-page preview; single-page project files and the old preview behavior stay unchanged
- 🌐 **Import & embed (v0.4.7 development line)**: "Functions → Import HTML" turns an existing web page into an editable session; "Functions → Embed third-party app" embeds GeoGebra / video / maps / CodePen via iframes
- ♻️ **Zero-copy assets & self-healing (v0.4.7 development line)**: the global asset library and project assets store only source references and content fingerprints, not image bytes; missing sources are found automatically, can be recovered from the last export folder, or explicitly "frozen into the project"

**Current version**: `0.4.7` (development build, stage 6 · defect closure and polish; the single source of truth is [`version.json`](version.json), and `package.json` is synced from it).

## ✨ Features

### 🎨 Canvas & Editing

- **WYSIWYG canvas**: flow layout first; elements can switch `position` (static/relative/absolute/fixed/sticky) to match real web behavior
- **Semantic elements**: `div / header / nav / section / main / article / aside / footer / headings / paragraphs / buttons / inputs / images…`; exports do not pile up `div`s
- **Template resource library**: 14 complete built-in page templates (brand home / marketing conversion / informational content / basic components), grouped by category and inserted with one click
- **Property panel**: box model (four values separately), positioning, colors and gradients, fonts, borders, shadows, quick helpers (Flex · Grid · text gradient) with live preview
- **Customizable right-hand panel**: Settings controls the global default open/closed state and order of sections (long-press the drag handle to reorder; the order really drives rendering, with the media card kept first). Per-element section memory is off by default so new elements follow the global defaults; elements without a selector always show "Selector & ID"
- **Alt box-model overlay**: hold Alt while dragging to see the margin (外边距) / border / padding / content boxes (like DevTools), with per-side values and positioning mode; `relative` also shows a red dashed arrow for the offset from its normal-flow position
- **Scroll-wheel values**: click any numeric field and scroll to increase/decrease (Shift = 10 at a time); commits on stop, and one focus session is one undo step
- **Design tokens**: define primary color / radius / spacing / font size / shadows as `--bc-*` variables and reference them with `var(--bc-primary)`; change once and the whole site follows. Tokens are exported into `:root` and keep working outside the app
- **Gradients**: PowerPoint-style visual gradient editor (angle dial + color stops + 26 presets) with lossless import of hand-written `linear-gradient(...)`; supports conic gradients and per-layer editing of multiple background layers (non-gradient layers are preserved as-is)
- **Quick helpers**: bundle multi-property CSS effects (Flex / Grid layout, text gradient) into one action; generated properties can be hidden from the CSS list with a global switch
- **Layer manager**: tree view of the DOM with drag-to-reorder, rename, show/hide and lock
- **Style system**: styles are extracted into reusable classes (`.bc-s-*`), same-name conflicts are unified, and exported CSS stays clean
- **Pseudo-class editing**: `:hover` / `:active` / `:focus` / `:link` with ready-made effects (lift / scale / glow / sink / outer halo…) and sliders for offset, scale, rotation, shadow and transition duration
- **Free toolbar pool + tool groups**: the toolbar has a main area and a fixed right area (both scroll horizontally with a vertical wheel), plus a "⋯ More" tray. Each button's dock area and order can be dragged in "Settings → Toolbar Manager"; buttons can be grouped into tool groups that expand on hover (copy/cut/paste → "Clipboard", desktop/tablet/phone → "Device"). A permanent "Tasks" button sits left of "⋯ More" and shows running download/update tasks (progress, MB downloaded, mirror) with stop / resume / cancel / open-zip-folder actions — tasks are main-process background jobs that survive view changes and restarts. Plugin-registered toolbar buttons can only go into "⋯ More"; use "＋ Insert button" in Toolbar Manager to place them in the main or right area
- **Direct canvas editing (hold Alt)**: normally the canvas only selects/previews; hold `Alt` to edit directly — drag an element's edge to resize, drag across the middle of text to change its font size (cursor hidden, live value), or drag the middle of other elements to move them. Dragging shows a live value bubble, persistent orange boundary lines and edge highlights, and one drag is one undo step. Movement/resizing has "walls": only `fixed` is limited by the viewport; other elements cannot leave the parent horizontally but can extend the canvas downward. Dragging past a wall switches to quick re-parenting (the element fades, a block highlights "Drop into this element", release to drop it in). `Alt + wheel` zooms precisely around the pointer (4% per step)
- **Text context menu** (no Alt needed; not shown on block containers): font size / weight / color / underline / strikethrough / italic, showing the text's own current values. Right-clicking the whole element or selecting the whole text writes whole-element CSS (shared with the property panel); selecting only part of the text wraps just that part in an inline `<span style>`
- **In-place text editing**: double-click a text element for an auto-growing multi-line editor; click elsewhere or press `Esc` to save, `Enter` for a new line. Newlines export as `<br>`, and a "show `<br>`" toggle marks line breaks in the editor
- **Marquee beyond the viewport**: dragging a selection box near the canvas edge auto-scrolls; the marquee is anchored to canvas content, so off-screen content can be selected without drift
- **Template elements stay editable**: template elements whose styles came from a parent's child-element rules (higher specificity) now have those declarations removed from the container rule when edited, so the element's own styles take effect (and export correctly)
- **Middle-click property search**: middle-click an element on the canvas, type a property name and press `Enter`; the right panel expands "CSS style properties" and jumps to the best match (typos, prefixes and pinyin initials are supported). Blue "added" results jump directly; white "not added" results only hint — use `Ctrl + Enter` to add and jump
- **Alt drag snapping**: while dragging with Alt, left/center/right and top/middle/bottom positions snap within 6px to the parent or other elements and show pink guide lines (PowerPoint style)
- **Selection frame (orange)**: normal canvas and imported pages share a parent-level overlay with a **4px thick orange frame**, white inner line and a large static orange halo. A new selection fades in first, then frame and halo breathe slowly on a 2-second cycle (opacity only); more than 5 selected elements hide the halo. The frame auto-hides when the pointer enters the selected element (0.3s fade-out) and returns after leaving a 50px margin (it does not hide right after selection; it must be left once first, and pressing the mouse while hidden does not bring it back). When the element's center moves outside the visible area, a **64px pure-orange SVG "↑" arrow** appears at the canvas edge (at most one per axis, so a tall element spanning the viewport no longer shows arrows at both top and bottom) with a glowing orange edge on the same side; click it to scroll back. Auto-hide can be turned off in Settings
- **Table editor (dedicated page)**: select a table and open its editor. Insert tracks between rows/columns show a `＋` on hover (the whole track is a hit area): click inserts one, press and drag right/down inserts N at once with a live highlight and count bubble (`Esc` cancels). Drag across cells for a rectangular selection (`Ctrl/⌘+click` adds, `Shift+click` extends from the anchor); the selection bar enables merge / split / header / delete row / delete column. `Del` clears text only; double-click edits a cell (`Enter` confirms, `Esc` cancels). `colspan`/`rowspan`/`scope` are supported with dedicated table CSS; `Ctrl+A` selects the whole table, `Ctrl+C` copies the selection as TSV (paste into Excel / WPS), `Ctrl+Shift+C` copies the whole table HTML
- **WYSIWYG table panel**: four sections — Selector & ID, Cell Settings, Table Settings, One-click Presets. Every change updates the table and the preview live; continuous edits merge into one undo step; "Auto-name" gives every inner element a unique selector (duplicate table names get `-2 / -3` suffixes and old generated selectors are rewritten)
- **Table naming & pre-export check**: only the outer `<table>` needs a class/ID; "Auto-name inner elements" generates precise relational selectors (e.g. `.data-table > tbody > tr:nth-child(2) > td:nth-child(1)`). Tables are **excluded** from the pre-export check by default (one `td/th` per cell would flood "unnamed element" warnings); enable "Include this table in the pre-export check" in the table editor's right panel. The wizard header states how many tables were skipped
- **Layout modes**: left sidebar layout / bottom bar layout (default, maximum canvas)

### 📦 Projects, Pages & Assets

- **Save / open project files** (`.bcproj`, a ZIP container)
- **Multi-tab projects**: open several pages like browser tabs with session restore. Close protection: an untouched empty tab closes directly; any edit (even drawn-then-deleted, i.e. a non-empty undo stack) asks for confirmation. Undo stacks are per tab
- **Single-page / multi-page projects**: project types are labeled "single-page project / multi-page project". In a multi-page project the page card bar switches pages, renames on double-click, and adds/deletes pages (delete asks for confirmation and is hidden when only one page remains). Switching pages clears the undo stack; undo never crosses pages; switching does not mark the project dirty
- **Site Structure (full screen)**: manage the whole site's folder layout in one place — each page's export path (editable, may contain subdirectories), five asset directories (images / videos / audio / fonts / other files, or custom, optionally split by type), automatic rewriting of page-to-page `<a href>` links on export, and binding an export folder. Structural problems (two pages exporting to the same file, a page placed inside an asset directory…) block export until fixed
- **Multi-page export**: each page becomes its own HTML at its page path (subdirectories supported); a shared asset referenced by several pages is copied once; old files are cleaned only according to the `.bc-site.json` manifest, so files you put in the export folder yourself are never deleted
- **Local multi-page preview**: **export to a folder first, then preview**; preview reads only the exported folder and never creates temporary preview files. A local static server starts silently in the background (bound to `127.0.0.1` only, port starting at `4173` and auto-incrementing), and the system browser opens the active page. The first preview explains how it works and offers "don't remind me again". If the project changed after export, a notice says the preview shows the last exported version; re-export to refresh. **Single-page projects keep the original preview (temporary file) unchanged**
- **Zero-copy project assets (Scheme R)**: assets imported from HTML or via "Import into current project" record only their source and content fingerprint (original file path, data-URI location in the original HTML, or original URL); no copy is written into the project or the global cache, and `.bcproj` does not embed asset bytes by default. Canvas, preview and export read the source directly; export writes one copy into the export folder
- **Asset self-healing**: when a source file is moved or deleted, it is searched by content hash in the source directory, the project directory and the last export directory, then reconnected automatically. Same-directory renames/moves are followed by `fs.watch` (reconnecting by hash after ~160ms). Asset cards offer "Relocate source file" and "Freeze into project". Before cleaning an old export folder, if an asset exists only there, the cleanup is blocked with an explanation
- **Freeze into project**: only an explicit "Freeze into project" writes the asset into `.bcproj`; after that it remains usable even if the source and export copies are deleted (reopening reads it straight from the container, without unpacking into the cache). The freeze entry is shown only for zero-copy (HTML-imported) projects; normal / legacy projects keep the embedded save mode and stay readable, with no automatic migration
- **Zero-copy global asset library**: global assets record only source paths and fingerprints (`data/global-assets.json`), not `data/cache/assets`; removing an entry never deletes the user's source file. Inserting a global asset into a project writes a reference; the only direction is "global → project". "Import into current project" never writes to the global library, which only grows when the user adds assets manually. Old cached assets become legacy records and are upgraded to source references when the same content is added again from its source
- **Project library**: cards show a rendered thumbnail of the **top of the page** (offscreen render in the main process, cached by project modification time; empty projects or failures fall back to a file icon), labeled "single-page project / multi-page project"
- **Delete project · three-step protection**: 🗑️ on a project card goes through (1) manually typing the full project name (autofill is not supported) → (2) three sliders with random directions/positions dragged in order 1→2→3 → (3) a final text confirmation. Clicking the backdrop does not close it (use the enlarged "Cancel" button); deleting also removes all snapshots and backups of that project
- **Site backup `.bcbak`**: a backup container shared by the web and desktop versions (see [.bcbak Site Backup Format](docs/整站备份格式-BCBACK.md))
- **Web version**: `pnpm build:web` produces a single-file `dist-web/index.html`; data lives in the browser (see [Web Version Guide](docs/网页版说明.md))
- **Settings center**: personalization / appearance / storage & cache / toolbar / extensions / about, including right-panel customization and selection-frame auto-hide
- **Startup cleanup**: optionally clears temporary caches and orphaned snapshots at startup
- **State memory**: switches, collapsed sections and panel widths are remembered

### 🌐 Import & Embed

- **Embed third-party apps (iframe)**: **Title bar → Functions → Page functions → Embed third-party app** (or double-click an existing embed block). The dialog first picks a **category** (video platforms / geometry & math / music / maps / forms / social / documents / design / charts / 3D…), then a **platform** (Bilibili / YouTube / GeoGebra / NetEase Cloud Music…), with a vertical form per platform (e.g. just the BV id for Bilibili). The "URL / Embed code / Local HTML" tabs allow full customization with sandbox / lazy-load / allow scripts / allow fullscreen switches. On the **canvas** the embed is visible but not interactive (clicking selects the element); in **preview / export** it is a real interactive iframe
- **Import HTML (reverse-import an existing page)**: **Title bar → Functions → Import HTML**, one `.html` file at a time. Import opens a **new session tab only** — it does not save a project or write project files, does not touch the currently open project, and you save it yourself with `Ctrl+S`
  - External CSS / JS is read and inlined; `@import`, background images, fonts, audio and video are collected into project assets; root-relative paths (`/assets/...`, `<base href="/">`) resolve against the HTML file's directory, including folders with spaces or Chinese characters
  - **Original stylesheets are kept (C mode)**: pseudo-elements, CSS variables, media queries, animations and flex/grid keep working as on the original site; common elements can be selected and edited in the right panel, while complex content (SVG / Canvas / WebGL / custom elements) is preserved as a block
  - The right-hand "CSS style properties" panel shows the declarations that matched the element in the original page (read-only baseline); changing one applies an override, and `styleClass` / the exporter merge the override with the original styles correctly
  - **Scripts run by default**: the canvas renders the full page in a live iframe; the "Scripts on/off" toggle in the toolbar stops script execution on the canvas only (preview / export still run them). Normal edits update the DOM in place — **no iframe reload, no script re-run** — preserving scroll position, custom scrollbars and JS state; toggling scripts reloads once
  - The import report lists editable element count, raw blocks, style/script/asset counts and any resources that failed to load. Some sites' scripts depend on their own server environment (login, APIs, relative fetch); those may still need hosting after export
- **Persistent "Functions" menu**: the title bar's Functions menu is the cross-page tool entry (Site Structure, Import HTML, Embed third-party app…), no longer hidden when empty

### 📤 Export & Preview

- **Pre-export check**: scans for serious problems before export/preview (a `:hover` rule without a class, duplicate IDs, inconsistent same-name styles…) and lists them by severity with one-click fixes (tables are skipped by default, see above)
- **Clean exported code**: class / relational selectors first; unnamed elements fall back to inline styles with a naming hint; pseudo-class styles need a class/ID/relational selector to work after export
- **Export HTML**: saves a single clean `.html`; multi-page projects export page by page via "Site Structure → Export to folder" (see above)
- **Preview**: single-page projects keep the original preview (temporary file opened in the default browser); multi-page projects use the local preview server (export first, see above)
- **Whole-page auto-fit**: at tablet / phone breakpoints, scan the whole page and suggest fixes (fixed width → 100%, multi-column → single column…); apply once and undo with one `Ctrl+Z`
- **Three device breakpoints**: desktop / tablet / phone = canvas width = edit breakpoint, switchable from the toolbar at any time (even with nothing selected); the "Device" icon follows the current device (adaptive or custom widths fall back to the nearest device), and the popover shows "Current: device · width"
- **Live device icon**: the toolbar's "Device" icon reflects the actual canvas width

### 🖥️ Interface & System

- **Font library**: a full-screen panel lists all system fonts plus a catalog of common fonts (pre-labeled "commercial use OK / check license" from public sources), with live preview, drag-to-reorder fallback chains and `@font-face` registration
- **User manual / Help Center**: menu "Help → User Manual" (or `F1`), opening the manual by default; the top switches between "Project introduction" `README.md`, "User manual" `docs/使用手册.md` and "Development history" `docs/开发历程.md`. The desktop build inlines all three documents at build time (offline); the web version loads them from a CDN. Full Markdown is rendered with **marked (MIT)**; search results are weighted and jump to the exact section across documents; a table of contents is generated on the left
- **In-app update center**: update checks and downloads fall back through three mirrors (NexaCode → gh-proxy(v4) → GitHub direct); the page has "Updatable", "Optional update (reinstall)" and "Version history" sections with Markdown release notes. All downloads/updates are main-process background tasks that can be paused (keeping the partial file) / resumed (HTTP Range) / cancelled, recorded in `data/tasks.json`. "Download zip" only saves the file and never replaces the app; only a real update shows the full-screen overlay and locks the editor, and replacement always excludes `data/`
- **Editor tips**: a rotating tip in the project tab bar changes every 15 seconds; double-click it to advance (`Shift + /` shows all shortcuts)
- **Full visual properties**: transform / box-shadow / text-shadow / transition / opacity / line-height all have sliders and presets
- **Visual border / shadow editor**: per-side width, style and color with live preview; box shadows support multiple layers and inset shadows
- **Unified button language + help bubbles**: all panel buttons share one baseline (`.btn-primary / secondary / danger / mini / ghost`); `?` help bubbles appear after a 0.5s hover with an exit animation
- **Thin scrollbars, no layout jitter**: scrollbars are slimmed globally and scroll containers reserve their gutter (`scrollbar-gutter: stable`)
- **Full-screen / modal dialog rule**: clicking the backdrop never closes a dialog; only an explicit Cancel / Close button (and `Esc` where allowed) closes it
- **Home page = browser-style new tab**: see About

## 🖼️ Screenshots

| Editor | Bottom layout · Templates |
| --- | --- |
| ![Editor](docs/screenshots/editor-初始界面.png) | ![Templates](docs/screenshots/layout-底部模板页.png) |

## 🛠️ Tech Stack

| Layer | Choice |
|---|---|
| Desktop shell | Electron 38 |
| Language | TypeScript 5.7 |
| Frontend framework | React 18 |
| State management | zustand |
| Package manager | pnpm |
| Build | electron-vite (Vite) |
| Packaging | electron-builder |
| Visual programming (planned) | Google Blockly |
| Code editor (planned) | Monaco Editor |

## 🚀 Quick Start

### Requirements

- Node.js ≥ 18 (20+ recommended)
- pnpm ≥ 9
- Git

### Development

```bash
pnpm install
pnpm dev
```

> The desktop shell is Electron; `pnpm dev` opens a local window.

### Build / Type-check / Tests

```bash
pnpm typecheck      # TypeScript type check
pnpm build          # build to out/ (prebuild syncs version.json and generates icons)
pnpm build:web      # build the single-file web version to dist-web/
pnpm test:e2e       # build + Playwright end-to-end tests (with screenshots; slow)
pnpm test:e2e:fast  # same suite without screenshots (daily regression)
pnpm test:probe     # targeted probes (tests/e2e/probe-*.mjs: tables, help center, project container, storage, multi-page, assets, import…)
pnpm test:probe:once # same, without retrying failures
pnpm test:unit      # Node unit tests (table ops / scene / pages / site map / import / backup / updater, seconds)

# Run a single probe (examples)
node tests/e2e/probe-table-settings.mjs     # every setting in the table right panel really works
node tests/e2e/probe-help.mjs               # Help Center: README rendering / TOC / search / animation
node tests/e2e/probe-projectfile.mjs        # .bcproj container: round-trip / read-only manifest / legacy JSON migration
node tests/e2e/probe-v047-multi-preview.mjs # multi-page local preview: export first, port auto-increment, reads the export folder only
node tests/e2e/probe-v047-finish.mjs        # zero-copy assets / self-healing / freeze / thumbnails / panel order / selection frame

# Git ignore-rule check: switching branches never surfaces generated files (see docs/Git分支使用说明.md, section 9)
pnpm git:doctor
```

> Screenshots are supporting evidence only: each is capped at 5s and failures do not abort the run; `--no-shots` / `BC_E2E_SHOTS=0` skips them.
> All implicit waits in the suite are tightened to 8s (Playwright's default is 30s).
> Before running E2E / probes, make sure `ELECTRON_RUN_AS_NODE=1` is **not** set in the terminal (common in Electron terminals); otherwise Electron degrades to plain Node and Playwright reports `Process failed to launch!`.
> Automated scripts run without stealing focus by default (`BC_NO_FOCUS=1`); their windows stay in the background and are for testing only.

### Packaging (Windows portable)

```bash
powershell -ExecutionPolicy Bypass -File build-exe.ps1
```

Outputs `dist\win-unpacked\` (portable folder) and `dist\BlockCanvas-<version>-win64.zip`.
Portable: **no installer, no AppData**; `data/extensions/` ships built-in plugins/resource packs with the zip.

**The version number has a single source: [`version.json`](version.json)** (`version` + `stage`). To change the version, edit only that file (currently `0.4.7` / `阶段 6 · 缺陷收口与体验打磨（开发版）`).

`tools/sync-version.mjs` syncs it into `package.json` (`version` → installer metadata / update center / in-app About; `stage` → the stage text on the About page). It runs as step 0 of `build-exe.ps1` and in the `prebuild` hook of `pnpm build`; you can also run `pnpm version:sync` manually, and `pnpm version:check` only validates consistency (exit code 1 on mismatch).

> Version rule: `0.X.X` = stage test build, `X.X` = stable release (e.g. 1.0, 2.3). The current version is in [`version.json`](version.json).

## 📁 Project Structure

```
BlockCanvas/
├─ src/
│  ├─ main/            # Electron main process (windows, menus, IPC, permissions, updater; assetRegistry / globalAssets / projectThumbs / previewServer / siteWriter …)
│  ├─ preload/         # preload script (window.bc bridge)
│  ├─ shared/          # pure logic shared by main and renderer (scenePages / siteMap / htmlImportUrl / inlineStyle / backup)
│  └─ renderer/        # React UI (canvas / element panel / inspector / layers / extensions / settings …)
│     ├─ components/   # UI components (canvas/ inspector/ site/ assets/ portrait/ ui/ …)
│     ├─ lib/          # pure logic: exporter, styleClass, htmlImport, importedMorph, siteExport, pluginHost, font catalog, design tokens, types, schema
│     ├─ store/        # zustand state (scene / toolbar / tab)
│     ├─ styles/       # semantic CSS shards (00-theme-tokens, 01-foundation … 63-v047-import; import order = cascade order)
│     └─ animations.css# animation system (tokens + all @keyframes; the only place animations are defined)
├─ extensions/         # built-in extension sources (packed into the zip at build time)
├─ builtin-extensions/ # built-in plugin / resource-pack seeds
├─ tests/
│  ├─ e2e/             # Playwright probes and screenshot scripts (probe-*.mjs)
│  └─ unit/            # Node unit tests (tables / scene / pages / site map / import / backup / updater …)
├─ tools/              # helper scripts (version sync, icon generation, git ignore doctor …)
├─ docs/               # documentation and screenshots
├─ data/               # all runtime data (portable; nothing in system directories)
│  ├─ projects/        # project files (.bcproj = ZIP container)
│  ├─ backups/         # automatic backup snapshots
│  ├─ session/         # session drafts (unsaved tabs)
│  ├─ tmp/             # app temp area (preview/ pages + system/ Chromium runtime temp)
│  ├─ config.json      # user settings (theme / layout / cleanup switches / update records …)
│  ├─ global-assets.json # global asset library (source references + fingerprints; no image copies)
│  ├─ tasks.json       # background download / update task records
│  ├─ cache/           # regenerable caches (e.g. project-thumbs/ project thumbnails)
│  ├─ downloads/       # "Download zip" destination
│  ├─ user-data/       # Chromium partition (Cache / Session Storage / Dictionaries …)
│  └─ extensions/      # runtime extension copies (built-in seeds + third-party extensions)
├─ electron-builder.yml  # packaging config
├─ build-exe.ps1         # one-step portable zip build (includes extensions/ sources)
└─ package.json
```

## 🤖 Notes for Contributors and AI Assistants

> This section is for AI assistants and new human contributors: check here first for "where to change what, and under which rules".

### ① Reading order (as needed)

| Situation | Read |
|---|---|
| First contact | This README's About / Tech Stack / Project Structure |
| How to use a feature | [User Manual](docs/使用手册.md) |
| Why a feature works this way | [Functional Plan](docs/功能规划.md) |
| Recent iterations and decisions | [Development History](docs/开发历程.md) (reverse chronological; problem → root cause → solution) |
| Stage acceptance checklist and next steps | [v0.4.0 Wrap-up & Next Stage Plan](docs/v0.4.0-收尾与下一阶段规划.md) (note superseded items) |
| Writing plugins / resource packs | [Extension Spec](docs/扩展规范.md) |
| Git branches / afraid of switching wrongly | [Git Branch Guide](docs/Git分支使用说明.md) |
| Logo / promotional art | [Icon Design](docs/图标设计.md) |

### ② Hard rules (violating them means rework)

1. **No `!important` in code** — raise selector specificity instead (e.g. `html[data-bc-dark] .canvas-wrap`).
2. **Animations are defined only in `src/renderer/animations.css`** (tokens `--dur-*/--ease-*` + all `@keyframes`); component styles only reference them via `animation: bcXxx var(--dur-*) var(--ease-*)`. Performance rule: **infinite animations may only animate `transform` / `opacity`**; `filter`, `box-shadow`, `backdrop-filter`, `outline` and `background-*` are paint properties and get expensive on large elements (bounded exceptions such as the selection-frame breathing are allowed). Reduced-motion is implemented by zeroing the `:root` tokens (no `!important`).
3. **CSS lives in semantic shards under `src/renderer/styles/`**: `00-theme-tokens` holds design tokens, `01..14` are base semantic shards, `15..63` are version increments; append new styles to the matching shard / new version shard. **The import order in `renderer/main.tsx` is the cascade order — do not reorder it.**
4. **Full-screen dialogs must `createPortal` to `document.body`** — an ancestor transform from the inspector collapse animation hijacks the containing block of `position: fixed`.
5. **Canvas rendering and HTML export share `lib/styleClass.ts`**; when changing style generation, consider both sides.
6. **Design tokens for user pages always use the `--bc-*` prefix**, strictly separated from the app's own UI variables (`--accent` etc.).
7. **User-toggleable / collapsible state must persist**, via `lib/usePersisted.ts` (`bc-flag:` prefix).
8. **Plugin changes must be synced to three copies**: `extensions/`, `data/extensions/`, `dist/win-unpacked/data/extensions/`.
9. **Exported code must be clean**: class / relational selectors first; unnamed elements use inline styles with a naming hint; pseudo-class styles need a class/ID/relational selector to work after export.
10. **PowerShell scripts (`build-exe.ps1` etc.) must be saved as UTF-8 with BOM**: Windows PowerShell 5.1 decodes BOM-less files as the system ANSI code page (GBK on Chinese machines), garbling Chinese comments and even breaking quotes. Verify the BOM after editing.
11. **Default padding on block containers must use four longhands** (never the `padding: '8px'` shorthand) — the four-value inputs read longhands, and a shorthand makes values show 0 and get overwritten.
12. **State selectors must not return new arrays/objects** (zustand + useSyncExternalStore would see a change on every call); passing a ref to a dynamic `<Tag>` triggers TS2590 — query the DOM with `data-bc-id`.
13. **`.canvas` must stay `position: relative`** (the anchor for absolutely positioned elements inside the canvas).

### ③ "Where to change X" file map

| What to change | Where |
|---|---|
| Toolbar buttons / dock areas | `components/Toolbar.tsx` + `store/toolbarStore.ts` + `ToolbarManagerSection` in Settings |
| Canvas / selection frame / marquee | `components/Canvas.tsx` + selection overlay and marquee components under `components/canvas/` |
| Property panel / section order | `components/Inspector.tsx` + `lib/inspectorPrefs.ts` + `components/InspectorCustomSettings.tsx` |
| Exported HTML/CSS | `lib/exporter.ts` + `lib/styleClass.ts` |
| Style classes / selector rules | `lib/styleClass.ts` (canvas = export) |
| Multi-page projects / pages / site structure | `src/shared/scenePages.ts` + `src/shared/siteMap.ts` + `components/PageCardsStrip.tsx` + `components/site/` + `lib/siteExport.ts` + `src/main/siteWriter.ts` |
| HTML reverse import | `lib/htmlImport.ts` + `lib/importedMorph.ts` + `lib/importedStyle.ts` + `components/ImportHtmlDialog.tsx` + `components/canvas/ImportedRuntime.tsx` |
| Zero-copy assets / self-healing / freeze | `src/main/assetRegistry.ts` + `src/main/globalAssets.ts` + `src/main/projectPack.ts` + `components/AssetGallery.tsx` |
| Local multi-page preview | `src/main/previewServer.ts` + `components/MultiPreviewNotice.tsx` + the preview entry in `components/Toolbar.tsx` |
| Project library thumbnails | `src/main/projectThumbs.ts` + `components/ProjectsCenter.tsx` |
| Gradients | `lib/gradient.ts` + `components/GradientEditor.tsx` |
| Font library | `lib/fontCatalog.ts` + `components/FontPickerModal.tsx` + `FontFamilyInput.tsx` |
| Design tokens | `lib/designTokens.ts` + `components/TokenPanel.tsx` + the token area of `ColorPicker.tsx` |
| Pseudo-class effects | `components/PseudoFx.tsx` + `lib/fx.ts` |
| Wheel value adjustment | `lib/wheelAdjust.ts` (±1 per notch, ±10 with Shift) |
| Main process / IPC / permissions | `src/main/main.ts` (local-fonts permission is granted here) |
| Plugin host / button registration | `lib/pluginHost.ts` (re-call `Bc.registerCommand` when a button's state changes) |
| Tabs / tips ticker | `components/ProjectTabBar.tsx` + `TipsTicker.tsx` |

### ④ Branch and release rhythm (since v0.4.1)

- **`alpha` = development branch**: commit locally after each round (and add a Development History entry); push to GitHub every 3–5 rounds (the user performs pushes).
- **`main` = stable branch**: when a minor version is complete and verified, merge alpha back into main (usually fast-forward), tag it as a milestone and push.
- No direct development on `main` (except small fixes), so every commit there is trustworthy.
- **`main` keeps only "release records"**: one commit per minor version (`v0.3.0` → `v0.3.1` → `v0.4.0` → … → `v0.4.6`); all process commits stay on `alpha`. Releasing a version means aligning main's tree to alpha's current state and committing:

  ```bash
  git switch main
  git read-tree -u --reset alpha     # make main's content equal alpha's current content (alpha untouched)
  git commit -m "v0.4.7: <one-line summary>"
  ```

- Version rule unchanged: `0.X.X` = stage test build, `X.X` = stable release; edit only [`version.json`](version.json).
- Branch mechanics and safe operations (including "how to get back after switching wrongly") are in the [Git Branch Guide](docs/Git分支使用说明.md); the repository also keeps historical snapshot branches such as `backup-main-*`, `backup-v042` and `rescue-wip` read-only.

### ⑤ Backup rules (since v0.4.1)

> Background: during v0.4.1 an accident deleted 39 component files at once; git archives restored everything with zero loss. Conclusion: **archive frequency must exceed accident frequency.**

1. **Commit at the end of every round**: before finishing any round of changes (even small fixes), run `git add -A && git commit`; never leave uncommitted changes for the next round.
2. **Commit before high-risk operations** (commit or stash first if the working tree is dirty): bulk delete / move / rename, any `git checkout/reset/clean` that discards changes, large refactors, CSS splits/merges, dependency upgrades, build-config changes, and any scripted bulk rewrite of source files.
3. **Recovery rule**: when many files are reported missing or corrupted, run `git status` first; if HEAD is intact, restore them in bulk with `git checkout -- <path>` instead of rewriting by hand.
4. **Remote backups are the user's responsibility**: pushes, tags and releases on GitHub are led by the user; when an AI needs to push, the user provides a one-time token (discarded after use; **never write a token into any code, document or config**).

### ⑥ Session workflow

1. Before starting: read this section + the latest 1–2 entries of the Development History.
2. While working: follow the 13 hard rules above; dialogs use portals; animations are referenced, not redefined.
3. Before finishing: run `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` + `node ./node_modules/electron-vite/bin/electron-vite.js build`; add a new entry at the top of the Development History (problem → root cause → solution, following the existing format).

## 🧩 Extension System

Extensions live under the app's `extensions/` directory:

```
extensions/
├─ plugins/<id>/        # plugins (manifest.json + executable code)
└─ resources/<id>/      # resource packs (manifest.json + templates/*.json)
```

See the [Extension Spec](docs/扩展规范.md) for details. Import / export / enable / disable extensions in "Settings → Plugins & Resource Packs".

## 🗺️ Roadmap

Current version **0.4.7 (development build, stage 6 · defect closure and polish)**; the version is defined by [`version.json`](version.json). Stages 0–4 and v0.4.5 / v0.4.6 are complete, and the v0.4.7 development line is being wrapped up. See the [Functional Plan](docs/功能规划.md) and [Backlog & Known Issues](docs/待办与已知问题.md) for the full plan.

- [x] Stage 0: minimal pipeline (drag element → style it → export)
- [x] Stage 1: HTML structure system
- [x] Stage 2: Flex helpers / style-class system
- [x] Stage 3: CSS class extraction + template resource packs + extension management + plugin system
- [x] Stage 4: pseudo-class editing / project save & open / full visual properties / inline text editing / settings center / portable storage / auto-update
- [x] Three responsive breakpoints (desktop / tablet / phone) + real viewport preview + whole-page auto-fit
- [x] Shortcut system (copy/paste/delete/undo/save/export…, `Shift + /` for all)
- [x] Pre-export check + design token system
- [x] v0.4.5: broad UI and interaction polish (UI consistency spec, touch and portrait shell redesign…)
- [x] v0.4.6: architecture refactor (Canvas / Inspector / main split) + single-file web version
- [x] v0.4.7 development line: single-page / multi-page projects, Site Structure and local multi-page preview, HTML reverse import, third-party embeds, zero-copy assets with self-healing / freeze, project-library page-top thumbnails, right-panel section order, unified selection-frame overlay
- [ ] Shared blocks (edit a header/footer once and update the whole site)
- [ ] Rulers
- [ ] Drag-and-drop layout (drag from the element panel / layer tree straight into the canvas)
- [ ] Undo history panel (visual list, jump back to any step)
- [ ] Layered plugin capabilities (read/modify scene, add panels, listen to events, controlled network/disk access)
- [ ] Later stages: Scratch-style visual programming (Blockly)
- [ ] Stable release (installer signing, full auto-update flow)

## 📄 License

[GNU AGPL-3.0](LICENSE) (**changed from MIT starting with v0.4.7**).

In one sentence: **using it yourself, modifying it for yourself, and websites you build with it are unrestricted**; if you distribute a modified version or host a modified version for others to use online, you must release the corresponding source code. Previously released MIT versions are not retroactive (old copies remain usable under MIT). See the [License Assessment](docs/许可证评估-AGPL.md) for details.

To contribute code or documentation: read [Contributing](CONTRIBUTING.md) first — every commit must carry a **DCO sign-off** (`git commit -s`), which is a precondition for accepting external contributions (see [Contributor Licensing · CLA / DCO](docs/贡献者许可-CLA与DCO.md)).

---
 **This project is participating in the [Jiangsu OPC Innovation and Entrepreneurship Competition](https://www.opcjs.com/) Youth AI Hackathon special event.**

---
## 🔩 Project Statement
This section always stays at the end of **README.md** (the Chinese README carries the canonical wording).

### Positioning
BlockCanvas is an **open-source** project **initiated by an individual developer** and **maintained long-term**. It is currently **not aimed at commercialization**; it exists mainly for learning, experimentation and personal tool exploration. Learning, discussion and feedback are welcome. Starting with **v0.4.7** the project is licensed under **GNU AGPL-3.0** (MIT before that).

### License

Starting with **v0.4.7**, this project is licensed under [GNU AGPL-3.0](LICENSE) (SPDX: `AGPL-3.0-only`); versions before v0.4.7 were MIT.

**No action required when you**:

- download the official build for your own use (building sites, learning, tinkering);
- modify the code and use it only locally, without distributing it;
- **use websites / HTML / CSS exported with it** — those are your own works and may be used commercially, closed-source or redistributed freely, without AGPL obligations.

**You must release source code when you**:

- **distribute** a modified version (packaging, uploading, selling copies, publishing a fork): the whole work remains under AGPL and the corresponding source must be provided;
- **make a modified version available online for others** (online service / SaaS): users must be given a way to obtain the source of that version (section 13).

What is not allowed is **closed-source distribution or a closed-source network service built on it**. Charging money, offering support and doing custom work are all allowed.

If any document still says MIT, it refers to versions before v0.4.7; this file and `LICENSE` prevail.

### Maintenance and updates
This is a **long-term project**; I will **keep iterating** and **improving** it.

### Contributing and feedback
Issues and Pull Requests are welcome.  
Learners are also welcome to fork the project for their own experiments.  
A feedback platform is being set up; you are welcome to submit usage feedback there later.

### Disclaimer
This is a personal open-source project provided "as is", without any express or implied warranty.  
Any consequences of using this project are borne by the user.

### AI usage note
During development I used AI Agent tools for essentially all code writing, documentation updates and debugging.
All core features, architectural decisions and final code were reviewed and integrated by me.
