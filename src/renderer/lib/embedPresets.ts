// ============================================================================
// BlockCanvas · 「嵌入第三方应用」预设（v0.4.7）
// ----------------------------------------------------------------------------
// 用户：「你给我 2~3 个第三方的文件实例，然后我自己尝试。同时这个功能能插入的代码也要
// 基本全部举例，包括 GeoGebra。做一个比较全面、细致的大弹窗用来设置。」
//
// 这里只放**纯数据**：每个预设给出名字 / 一句话说明 / 填充方式（网址 or 整段嵌入代码）。
// 弹窗只负责把选中的预设灌进表单，用户还可以自己改成别的网址 / 代码。
//
// ⚠ 第三方内容的可用性与授权归各厂商：
//   · GeoGebra 只允许非商业使用其 Web 服务/素材（商用需向其购买授权）；
//   · B 站 / YouTube / 网易云等也各有嵌入条款；
//   · 我们只生成标准 <iframe>，不内置也不代理任何第三方脚本。
// ============================================================================

export interface EmbedPreset {
  id: string;
  name: string;
  desc: string;
  /** url = 填网址；code = 粘贴整段嵌入代码（可含 <script>） */
  kind: 'url' | 'code';
  url?: string;
  code?: string;
  /** 需要用户替换的占位符提示（没有就不显示） */
  fillHint?: string;
  /** 来源说明 / 授权提醒 */
  note?: string;
}

/** 默认沙箱：允许脚本/同源/表单/弹窗，不允许 top 导航（第三方跑不起来最常见就是少了 allow-scripts） */
export const DEFAULT_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation';

export const EMBED_PRESETS: EmbedPreset[] = [
  {
    id: 'geogebra',
    name: 'GeoGebra 图形 / 计算器',
    desc: '交互式数学图形、函数、几何作图。',
    kind: 'url',
    url: 'https://www.geogebra.org/material/iframe/id/REPLACE_MATERIAL_ID/width/800/height/600/border/888888/sfsb/true/smb/false/stb/false/stbh/false/ai/false/asb/false/sri/true/rc/false/ld/false/sdz/true/ctl/false',
    fillHint: '把 URL 里的 REPLACE_MATERIAL_ID 换成你在 geogebra.org 素材页看到的 id（素材页 → 分享 → 嵌入 → 复制 iframe 代码最稳）。',
    note: 'GeoGebra 的 Web 服务与语言文件是「非商业」授权；商用网站请先向 GeoGebra 购买商业授权，并保留 “Made with GeoGebra®” 署名。'
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩 视频',
    desc: '粘贴 B 站播放器 iframe，支持弹幕/全屏。',
    kind: 'code',
    code: '<iframe src="//player.bilibili.com/player.html?bvid=BV1GJ411x7h7&page=1&autoplay=0&high_quality=1" scrolling="no" border="0" frameborder="no" framespacing="0" allowfullscreen="true" style="width:100%;height:100%;border:0;"></iframe>',
    fillHint: '把 bvid= 后面的 BV 号换成你的视频（B 站视频页 → 分享 → 嵌入代码）。',
    note: 'B 站播放器要求页面通过 http(s) 访问（file:// 下可能不加载）。'
  },
  {
    id: 'youtube',
    name: 'YouTube 视频',
    desc: '标准 /embed 播放器，支持全屏。',
    kind: 'url',
    url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
    fillHint: '把 /embed/ 后面的视频 id 换成你的（YouTube 视频 → 分享 → 嵌入）。',
    note: '国内网络可能无法访问 YouTube；导出后需要访客能连上 youtube.com。'
  },
  {
    id: 'netease-music',
    name: '网易云音乐 单曲',
    desc: '一条 66px 高的迷你播放条。',
    kind: 'code',
    code: '<iframe src="//music.163.com/outchain/player?type=2&id=186016&auto=0&height=66" frameborder="no" border="0" marginwidth="0" marginheight="0" style="width:100%;height:66px;border:0;"></iframe>',
    fillHint: '把 id= 后面的数字换成歌曲 id（网易云歌曲页 → 生成外链播放器）。',
    note: '网易云外链播放器在部分地区/网络下会拒绝加载。'
  },
  {
    id: 'codepen',
    name: 'CodePen 代码演示',
    desc: '嵌入一个可运行的前端小样（含 JS）。',
    kind: 'code',
    code: '<p class="codepen" data-height="420" data-default-tab="result" data-slug-hash="REPLACE_SLUG" data-user="REPLACE_USER" style="height:420px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border:2px solid;margin:1em 0;padding:1em;"><span>See the Pen <a href="https://codepen.io/REPLACE_USER/pen/REPLACE_SLUG">demo</a> on CodePen.</span></p>\n<script async src="https://cpwebassets.codepen.io/assets/embed/ei.js"></script>',
    fillHint: '把 REPLACE_SLUG / REPLACE_USER 换成你自己的 CodePen 作品。',
    note: 'CodePen 的嵌入脚本需要在线的 cpwebassets.codepen.io。'
  },
  {
    id: 'blank',
    name: '空白网址 / 自定义',
    desc: '自己填一个要嵌入的页面地址。',
    kind: 'url',
    url: '',
    fillHint: '填任何允许被 iframe 嵌入的网址（对方站点若设了 X-Frame-Options / CSP frame-ancestors，会拒绝显示）。'
  }
];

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
