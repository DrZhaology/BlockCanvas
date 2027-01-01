// ============================================================================
// BlockCanvas · 「嵌入第三方应用」平台库（v0.4.7 第 5 轮重构）
// ----------------------------------------------------------------------------
// 用户：「先选择插入什么东西（视频平台 / 几何素材…），点进去是二级菜单（B 站 / YouTube…），
//   收录尽可能多的平台；选了具体平台才显示它的设置项，竖向排列、每个设置项都有小问号；
//   不同平台用人性化的填法（例如 B 站直接填 BV 号）；插入 HTML / URL 也搬进来；只有一颗插入按钮。」
//
// 这里只放**纯数据 + 一个纯函数 buildEmbedContent**：
//   · 目录 categories → 平台 platforms（带 catId）；
//   · 每个平台声明 kind（url = 由模板拼出 src；code = 由模板拼出一段嵌入代码再包成 srcdoc）；
//   · fields 描述"要用户填哪几个空"，填完用 urlTemplate / codeTemplate 把 {key} 替换成值。
//
// 为什么这样设计：绝大多数第三方播放器/地图/文档都支持"直接用 URL 被 iframe 嵌入"，
// 所以能拼 URL 的一律 kind='url'（导出的就是干净的 <iframe src>）；只有真正依赖脚本
// 的平台（微博 / X / SoundCloud…）才退化成"粘贴整段嵌入代码"（kind='code'）。
//
// ⚠ 第三方内容的可用性与授权归各厂商，我们只生成标准 <iframe>，不内置也不代理任何脚本。
// ============================================================================

export interface EmbedField {
  key: string;
  label: string;
  placeholder?: string;
  /** 设置项小问号里的提示 */
  help: string;
  kind?: 'text' | 'textarea' | 'url';
  defaultValue?: string;
  required?: boolean;
}

export interface EmbedCategory {
  id: string;
  name: string;
  desc: string;
}

export interface EmbedPlatform {
  id: string;
  catId: string;
  name: string;
  desc: string;
  kind: 'url' | 'code';
  urlTemplate?: string;
  codeTemplate?: string;
  fields?: EmbedField[];
  note?: string;
}

/** 默认沙箱：允许脚本/同源/表单/弹窗，不允许 top 导航（第三方跑不起来最常见就是少了 allow-scripts） */
export const DEFAULT_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation';

export const EMBED_CATEGORIES: EmbedCategory[] = [
  { id: 'video', name: '视频平台', desc: 'B 站 / YouTube / 优酷 / 腾讯视频 等播放器' },
  { id: 'math', name: '几何 · 数学', desc: 'GeoGebra / Desmos 等可交互数学内容' },
  { id: 'music', name: '音乐 · 音频', desc: '网易云 / Spotify 等播放器或外链' },
  { id: 'code', name: '代码 · 演示', desc: 'CodePen / CodeSandbox / JSFiddle 等' },
  { id: 'map', name: '地图 · 位置', desc: 'Google 地图 / 高德 / 百度 等' },
  { id: 'form', name: '表单 · 问卷', desc: 'Typeform / Google 表单 / 问卷星 等' },
  { id: 'social', name: '社交 · 动态', desc: '微博 / X(Twitter) / Instagram 等' },
  { id: 'doc', name: '文档 · 演示稿', desc: 'Google 文档 / 幻灯片 / 腾讯文档 等' },
  { id: 'design', name: '设计 · 原型', desc: 'Figma / Canva / Miro 等' },
  { id: 'chart', name: '图表 · 数据', desc: 'Tableau / Datawrapper 等可视化' },
  { id: 'model', name: '3D · 模型', desc: 'Sketchfab 等三维查看器' },
  { id: 'custom', name: '自定义 · 高级', desc: '插入网址 / 整段 HTML / 本地 HTML 文件' }
];

// 便捷：贴整段嵌入代码的通用字段
const PASTE_CODE_FIELD = (help = '到平台页面点「分享 / 嵌入」，把那一整段 <iframe> 或 <script> 代码原样粘进来。'): EmbedField => ({
  key: 'code', label: '粘贴嵌入代码', kind: 'textarea', required: true,
  placeholder: '<iframe src="…"></iframe>', help
});

export const EMBED_PLATFORMS: EmbedPlatform[] = [
  // ---------------- 视频 ----------------
  {
    id: 'bilibili', catId: 'video', name: '哔哩哔哩（B 站）', desc: '填 BV 号即可，支持分 P。', kind: 'url',
    urlTemplate: 'https://player.bilibili.com/player.html?bvid={bv}&page={page}&autoplay=0&high_quality=1',
    fields: [
      { key: 'bv', label: '视频 BV 号', placeholder: 'BV1GJ411x7h7', required: true, help: 'B 站视频地址里 /video/ 后面那段，以 BV 开头。例如 BV1GJ411x7h7。' },
      { key: 'page', label: '第几个分 P', placeholder: '1', defaultValue: '1', help: '多 P 视频选第几集，从 1 开始；只有一个分 P 就保持 1。' }
    ],
    note: 'B 站播放器要求页面通过 http(s) 访问，file:// 下可能不加载；导出后需要访客能连上 bilibili.com。'
  },
  {
    id: 'youtube', catId: 'video', name: 'YouTube', desc: '标准 /embed 播放器，支持全屏。', kind: 'url',
    urlTemplate: 'https://www.youtube.com/embed/{vid}',
    fields: [{ key: 'vid', label: '视频 ID', placeholder: 'dQw4w9WgXcQ', required: true, help: '视频链接里 v= 后面的那串（或 youtu.be/ 后面的那串）就是视频 ID。' }],
    note: '国内网络可能无法访问 YouTube；导出后需要访客能连上 youtube.com。'
  },
  {
    id: 'youku', catId: 'video', name: '优酷', desc: '优酷开放播放器。', kind: 'url',
    urlTemplate: 'https://player.youku.com/embed/{vid}',
    fields: [{ key: 'vid', label: '视频 ID', placeholder: 'XNjM...', required: true, help: '优酷视频页「分享 → 复制 Flash/HTML 地址」里的那串 ID。' }]
  },
  {
    id: 'qqvideo', catId: 'video', name: '腾讯视频', desc: '腾讯视频 iframe 播放器。', kind: 'url',
    urlTemplate: 'https://v.qq.com/txp/iframe/player.html?vid={vid}',
    fields: [{ key: 'vid', label: '视频 VID', placeholder: 'k0024...', required: true, help: '腾讯视频页「分享 → 嵌入代码」里 vid= 后面那串。' }]
  },
  {
    id: 'vimeo', catId: 'video', name: 'Vimeo', desc: 'Vimeo 播放器。', kind: 'url',
    urlTemplate: 'https://player.vimeo.com/video/{vid}',
    fields: [{ key: 'vid', label: '视频 ID', placeholder: '76979871', required: true, help: 'Vimeo 视频地址末尾的那串数字，就是视频 ID。' }]
  },
  {
    id: 'douyin', catId: 'video', name: '抖音', desc: '抖音没有稳定的纯 URL 播放器，用分享里的嵌入代码。', kind: 'code',
    codeTemplate: '{code}',
    fields: [PASTE_CODE_FIELD('抖音视频页「分享 → 复制链接 / 嵌入代码」，把得到的代码粘进来；抖音外链在不同网络下可能不加载。')]
  },

  // ---------------- 几何 / 数学 ----------------
  {
    id: 'geogebra', catId: 'math', name: 'GeoGebra 图形 / 计算器', desc: '交互式数学图形、函数、几何作图。', kind: 'url',
    urlTemplate: 'https://www.geogebra.org/material/iframe/id/{id}/width/800/height/600/border/888888/sfsb/true/smb/false/stb/false/stbh/false/ai/false/asb/false/sri/true/rc/false/ld/false/sdz/true/ctl/false',
    fields: [{ key: 'id', label: '素材 ID', placeholder: '例如 12345678', required: true, help: '打开 geogebra.org 素材页，地址栏 /m/ 后面那串数字就是素材 ID；也可以在素材页「分享 → 嵌入」里复制整段代码。' }],
    note: 'GeoGebra 的 Web 服务与语言文件是「非商业」授权；商用网站请先向 GeoGebra 购买商业授权，并保留 “Made with GeoGebra®” 署名。'
  },
  {
    id: 'desmos', catId: 'math', name: 'Desmos 图形计算器', desc: '函数绘图、可交互。', kind: 'url',
    urlTemplate: 'https://www.desmos.com/calculator/{id}?embed',
    fields: [{ key: 'id', label: '图形 ID', placeholder: '留空显示空白画板', help: '在 Desmos 里保存图形后，地址栏 /calculator/ 后面那串就是 ID；留空会显示一块空白交互画板。' }]
  },
  {
    id: 'polypad', catId: 'math', name: 'Mathigon Polypad', desc: '数学教具画板。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('在 Mathigon Polypad 里点「分享 → 嵌入」复制代码。')]
  },
  {
    id: 'wolfram', catId: 'math', name: 'Wolfram Alpha', desc: '计算知识引擎小部件（脚本）。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('Wolfram Alpha 结果页「嵌入」给出的是一段带 <script> 的小部件代码。')]
  },

  // ---------------- 音乐 ----------------
  {
    id: 'netease', catId: 'music', name: '网易云音乐', desc: '迷你外链播放条（默认 66px 高，可在右侧属性面板调高度）。', kind: 'url',
    urlTemplate: 'https://music.163.com/outchain/player?type=2&id={id}&auto=0&height=66',
    fields: [{ key: 'id', label: '歌曲 ID', placeholder: '186016', required: true, help: '网易云歌曲页「生成外链播放器」里 id= 后面那串数字。' }],
    note: '网易云外链播放器在部分地区/网络下会拒绝加载。'
  },
  {
    id: 'spotify', catId: 'music', name: 'Spotify', desc: '单曲 / 专辑 / 歌单播放器。', kind: 'url',
    urlTemplate: 'https://open.spotify.com/embed/track/{id}',
    fields: [{ key: 'id', label: '内容 ID', placeholder: '4uLU6hMCjMI75M1A2tKUQC', required: true, help: 'Spotify 链接 /track/、/album/、/playlist/ 后面那串。这里默认按"单曲"嵌入。' }]
  },
  {
    id: 'qqmusic', catId: 'music', name: 'QQ 音乐', desc: '用官方外链代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('QQ 音乐歌曲页「分享 → 嵌入播放器」复制代码。')]
  },
  {
    id: 'soundcloud', catId: 'music', name: 'SoundCloud', desc: '用官方嵌入代码（依赖脚本）。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('SoundCloud 分享面板「Embed」给出的是一段带 <script> 的代码。')]
  },

  // ---------------- 代码 / 演示 ----------------
  {
    id: 'codepen', catId: 'code', name: 'CodePen', desc: '嵌入一个可运行的前端小样。', kind: 'url',
    urlTemplate: 'https://codepen.io/{user}/embed/{slug}?default-tab=result',
    fields: [
      { key: 'user', label: '作者用户名', placeholder: 'username', required: true, help: 'CodePen 作品地址 /pen/ 前面那段（pen 的拥有者）。' },
      { key: 'slug', label: '作品 Slug', placeholder: 'abcdefg', required: true, help: 'CodePen 作品地址 /pen/ 后面那段哈希，例如 AbCdEf。' }
    ]
  },
  {
    id: 'codesandbox', catId: 'code', name: 'CodeSandbox', desc: '嵌入一个在线沙盒工程。', kind: 'url',
    urlTemplate: 'https://codesandbox.io/embed/{id}',
    fields: [{ key: 'id', label: '沙盒 ID', placeholder: 'react', required: true, help: 'CodeSandbox 工程地址 /s/ 后面那段 ID。' }]
  },
  {
    id: 'jsfiddle', catId: 'code', name: 'JSFiddle', desc: '嵌入一个 fiddle。', kind: 'url',
    urlTemplate: 'https://jsfiddle.net/{id}/embedded/',
    fields: [{ key: 'id', label: 'Fiddle 路径', placeholder: 'user/abcdef', required: true, help: 'JSFiddle 地址里域名后面的整段，例如 user/abcdef。' }]
  },
  {
    id: 'stackblitz', catId: 'code', name: 'StackBlitz', desc: '嵌入在线 IDE 工程。', kind: 'url',
    urlTemplate: 'https://stackblitz.com/edit/{id}?embed=1',
    fields: [{ key: 'id', label: '工程 ID', placeholder: 'new-project', required: true, help: 'StackBlitz 地址 /edit/ 后面那段。' }]
  },
  {
    id: 'gist', catId: 'code', name: 'GitHub Gist', desc: '用官方嵌入脚本。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('在 Gist 页面点「Embed」拿到的是一段带 <script> 的代码。')]
  },

  // ---------------- 地图 ----------------
  {
    id: 'googlemaps', catId: 'map', name: 'Google 地图', desc: '按地点/地址/经纬度搜一个位置。', kind: 'url',
    urlTemplate: 'https://maps.google.com/maps?q={q}&z={z}&output=embed',
    fields: [
      { key: 'q', label: '地点 / 地址 / 经纬度', placeholder: '北京市天安门 或 39.9,116.4', required: true, help: '填地名、详细地址，或“纬度,经度”坐标都行。' },
      { key: 'z', label: '缩放级别', placeholder: '15', defaultValue: '15', help: '1（全球）到 20（街道），常用 13~17。' }
    ]
  },
  {
    id: 'osm', catId: 'map', name: 'OpenStreetMap', desc: '用 OSM 的导出嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('在 openstreetmap.org 右下「分享 → HTML」复制一小段 <iframe> 代码。')]
  },
  {
    id: 'amap', catId: 'map', name: '高德地图', desc: '需申请 Key，用「地图组件」嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('在高德开放平台建应用拿 Key，用「地图组件 / 嵌入代码」生成后整段贴进来。')]
  },
  {
    id: 'baidumap', catId: 'map', name: '百度地图', desc: '用「生成器」得到的嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('百度地图「地图生成器」生成后复制的那段 <iframe> / <script> 代码。')]
  },

  // ---------------- 表单 / 问卷 ----------------
  {
    id: 'typeform', catId: 'form', name: 'Typeform', desc: '嵌入一份 Typeform 表单。', kind: 'url',
    urlTemplate: 'https://form.typeform.com/to/{id}',
    fields: [{ key: 'id', label: '表单 ID', placeholder: 'xxxxxx', required: true, help: 'Typeform 表单地址 /to/ 后面那段就是 ID。' }]
  },
  {
    id: 'googleforms', catId: 'form', name: 'Google 表单', desc: '嵌入 Google Forms 问卷。', kind: 'url',
    urlTemplate: 'https://docs.google.com/forms/d/e/{id}/viewform?embedded=true',
    fields: [{ key: 'id', label: '表单 ID', placeholder: '1FAIpQLS...', required: true, help: 'Google 表单「发送 → 嵌入 HTML」里 src 中 /d/e/ 与 /viewform 之间那串长 ID。' }]
  },
  {
    id: 'wjx', catId: 'form', name: '问卷星', desc: '用问卷星提供的嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('问卷星问卷「分享 → 嵌入」得到的 <iframe> 代码。')]
  },
  {
    id: 'jinshuju', catId: 'form', name: '金数据', desc: '用金数据提供的嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('金数据表单「分享 → 嵌入网页」拿到的代码。')]
  },
  {
    id: 'txsurvey', catId: 'form', name: '腾讯问卷', desc: '用腾讯问卷提供的嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('腾讯问卷「分享 → 嵌入」得到的代码。')]
  },

  // ---------------- 社交 / 动态 ----------------
  {
    id: 'weibo', catId: 'social', name: '微博', desc: '用微博「嵌入」代码（依赖脚本）。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('微博正文「…→ 嵌入」给出的是一段带 <script> 的代码。')],
    note: '微博嵌入脚本在国内较稳定、海外可能不加载。'
  },
  {
    id: 'twitter', catId: 'social', name: 'X（Twitter）', desc: '用官方嵌入代码（依赖脚本）。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('推文「⋯→ Embed post」给出的是一段 <blockquote> + <script> 代码。')],
    note: '国内网络通常无法加载 X 的脚本。'
  },
  {
    id: 'instagram', catId: 'social', name: 'Instagram', desc: '用官方嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('Instagram 帖子「⋯→ 嵌入」给出的是一段 <blockquote> + <script> 代码。')]
  },

  // ---------------- 文档 / 演示稿 ----------------
  {
    id: 'gdocs', catId: 'doc', name: 'Google 文档', desc: '嵌入一份 Google Docs 文档。', kind: 'url',
    urlTemplate: 'https://docs.google.com/document/d/{id}/preview',
    fields: [{ key: 'id', label: '文档 ID', placeholder: '1AbC...', required: true, help: 'Google 文档地址 /d/ 与 /edit 之间那串长 ID。' }]
  },
  {
    id: 'gslides', catId: 'doc', name: 'Google 幻灯片', desc: '嵌入可翻页的幻灯片。', kind: 'url',
    urlTemplate: 'https://docs.google.com/presentation/d/{id}/embed',
    fields: [{ key: 'id', label: '演示文稿 ID', placeholder: '1AbC...', required: true, help: 'Google 幻灯片地址 /d/ 与 /edit 之间那串 ID。' }]
  },
  {
    id: 'gsheets', catId: 'doc', name: 'Google 表格', desc: '嵌入一份只读表格。', kind: 'url',
    urlTemplate: 'https://docs.google.com/spreadsheets/d/{id}/preview',
    fields: [{ key: 'id', label: '表格 ID', placeholder: '1AbC...', required: true, help: 'Google 表格地址 /d/ 与 /edit 之间那串 ID。' }]
  },
  {
    id: 'tencentdoc', catId: 'doc', name: '腾讯文档', desc: '用腾讯文档「分享 → 嵌入」代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('腾讯文档「分享 → 嵌入」得到的代码。')]
  },

  // ---------------- 设计 / 原型 ----------------
  {
    id: 'figma', catId: 'design', name: 'Figma', desc: '嵌入可缩放查看的 Figma 稿。', kind: 'url',
    urlTemplate: 'https://www.figma.com/embed?embed_host=share&url={url}',
    fields: [{ key: 'url', label: 'Figma 文件链接', kind: 'url', placeholder: 'https://www.figma.com/file/…', required: true, help: '把浏览器里 Figma 文件的完整链接整段贴进来（要设成“获得链接的人可查看”），程序会自动编码后嵌入。' }]
  },
  {
    id: 'canva', catId: 'design', name: 'Canva', desc: '用 Canva「嵌入」代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('Canva 设计「分享 → 更多 → 嵌入」得到的代码。')]
  },
  {
    id: 'miro', catId: 'design', name: 'Miro 白板', desc: '用 Miro 的 live-embed。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('Miro 白板「导出 → 嵌入」得到的代码。')]
  },

  // ---------------- 图表 / 数据 ----------------
  {
    id: 'tableau', catId: 'chart', name: 'Tableau Public', desc: '嵌入一个 Tableau 视图。', kind: 'url',
    urlTemplate: 'https://public.tableau.com/views/{path}?:showVizHome=no&:embed=true',
    fields: [{ key: 'path', label: '视图路径', placeholder: 'Sales/Overview', required: true, help: 'Tableau Public 视图地址 /views/ 与 ?: 之间那段，例如 Sales/Overview。' }]
  },
  {
    id: 'datawrapper', catId: 'chart', name: 'Datawrapper', desc: '用 Datawrapper 的嵌入代码。', kind: 'code',
    codeTemplate: '{code}', fields: [PASTE_CODE_FIELD('Datawrapper 图表「Publish → Embed」给出的一段代码。')]
  },

  // ---------------- 3D ----------------
  {
    id: 'sketchfab', catId: 'model', name: 'Sketchfab', desc: '嵌入可旋转的 3D 模型。', kind: 'url',
    urlTemplate: 'https://sketchfab.com/models/{id}/embed',
    fields: [{ key: 'id', label: '模型 ID', placeholder: 'a1b2c3d4...', required: true, help: 'Sketchfab 模型地址 /models/ 后面那串 ID。' }]
  },

  // ---------------- 自定义 / 高级 ----------------
  {
    id: 'custom-url', catId: 'custom', name: '插入网址', desc: '填一个允许被 iframe 嵌入的页面地址。', kind: 'url',
    urlTemplate: '{url}',
    fields: [{ key: 'url', label: '网页地址', kind: 'url', placeholder: 'https://example.com/embed', required: true, help: '填任何允许被 iframe 嵌入的网址。对方站点若设了 X-Frame-Options / CSP frame-ancestors，会拒绝显示（空白）。' }]
  },
  {
    id: 'custom-html', catId: 'custom', name: '插入 HTML 代码', desc: '粘贴一整段 HTML（可含 <script>）。', kind: 'code',
    codeTemplate: '{code}',
    fields: [{ key: 'code', label: 'HTML 代码', kind: 'textarea', placeholder: '<div>…</div>\n<script>…</script>', required: true, help: '粘贴任意 HTML / 嵌入代码。如果只是一段 <iframe>/<script>，程序会补一个最小页面骨架再嵌进来。' }]
  }
];

/** 某分类下有哪些平台 */
export function platformsInCategory(catId: string): EmbedPlatform[] {
  return EMBED_PLATFORMS.filter((p) => p.catId === catId);
}

/** 用字段值把 urlTemplate / codeTemplate 里的 {key} 替换成实际值 */
export function buildEmbedContent(p: EmbedPlatform, values: Record<string, string>): { src: string; srcdoc: string; code: string } {
  const raw = (k: string) => (values[k] ?? '').toString();
  if (p.kind === 'url') {
    const tpl = p.urlTemplate ?? '{url}';
    const src = tpl.replace(/\{(\w+)\}/g, (_m, k: string) => encodeURIComponent(raw(k)));
    return { src, srcdoc: '', code: '' };
  }
  // code：整段 HTML，占位符按原样替换（不编码，否则会把 HTML 转义坏）
  const code = (p.codeTemplate ?? '{code}').replace(/\{(\w+)\}/g, (_m, k: string) => raw(k));
  return { src: '', srcdoc: code.trim() ? toSrcdocDocument(code) : '', code };
}

/**
 * 把"粘贴的整段嵌入代码"包成可放进 srcdoc 的完整文档。
 * 已经是一整页（有 <html 或 <!doctype）就原样用；否则只补最小骨架 + 去边距。
 */
export function toSrcdocDocument(code: string): string {
  const raw = String(code || '').trim();
  if (!raw) return '';
  if (/<html[\s>]/i.test(raw) || /<!doctype/i.test(raw)) return raw;
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<style>html,body{margin:0;padding:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}</style>'
    + '</head><body>' + raw + '</body></html>';
}

/** 从一段 iframe 嵌入代码里抠出 src（用于"代码模式但只有 iframe"时给出更友好的预览/替换） */
export function extractIframeSrc(code: string): string {
  const m = /<iframe[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(String(code || ''));
  return m ? m[1] : '';
}
