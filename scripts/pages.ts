// 构建时给能被搜到、常被转发的页面各出一份 HTML：标题、简介、正式网址都是这一页自己的，
// 规则和教程页还把正文放进 noscript（不跑脚本的搜索引擎也读得到）。脚本照旧由同一个入口接管页面。
// 其余地址（对局、棋谱、分享）仍由首页那份 HTML 打开。

import { LESSONS, type Text } from '../src/puzzles/lessons.ts';
import { RULES } from '../src/puzzles/rules-text.ts';

export const ORIGIN = 'https://shoutan.mostone.net';

interface Page {
  path: string;
  title: string;
  desc: string;
  /** 正文：放进 noscript */
  body?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const para = (x: Text) => `<p>${esc(x.zh)}</p><p lang="en">${esc(x.en)}</p>`;

const PAGES: Page[] = [
  {
    path: '/go',
    title: '围棋在线下，免登录 · 手谈',
    desc: '免费在线围棋：和电脑下 9 路、13 路、19 路（用 KataGo），或者发一个链接约朋友对局；没学过就从几分钟一盘的吃子棋开始。不用注册，没有广告。',
  },
  { path: '/go/capture', title: '吃子围棋：几分钟学会，免登录在线下 · 手谈', desc: '围棋入门玩法：围住对方的棋子就能提走，先提够约定数量的赢。和电脑、朋友或同屏下，几分钟一盘，不用注册。' },
  {
    path: '/puzzles',
    title: '每日一题：五子棋和围棋题库 · 手谈',
    desc: '每天一道棋题，外加从易到难的题库：五子棋冲四取胜和防守，围棋吃子和逃子。下错会摆出对方的应手，解开后逐手讲解。',
  },
  { path: '/analyze', title: '五子棋 AI 分析：随便摆棋，看该下哪 · 手谈', desc: '摆出任意一个五子棋局面，电脑告诉你谁占优、下一手该下哪。免费，不用注册。' },
  { path: '/go/analyze', title: '围棋 AI 分析：随便摆棋，看该下哪 · 手谈', desc: '摆出任意一个围棋局面，用 KataGo 看胜率、目数和推荐的下一手。在浏览器里算，免费，不用注册。' },
  ...(['gomoku', 'go'] as const).flatMap((game): Page[] => {
    const r = RULES[game];
    const name = game === 'gomoku' ? '五子棋' : '围棋';
    return [
      {
        path: `/rules/${game}`,
        title: `${r.title.zh} · 手谈`,
        desc: r.intro.zh,
        body: `<h1>${esc(r.title.zh)}</h1>${para(r.intro)}${r.sections.map((s) => `<h2>${esc(s.title.zh)}</h2>${s.body.map(para).join('')}`).join('')}`,
      },
      ...LESSONS[game].map((l, i) => ({
        path: `/learn/${game}/${i + 1}`,
        title: `${l.title.zh} · ${name}入门第 ${i + 1} 课 · 手谈`,
        desc: l.body.zh,
        body: `<h1>${esc(l.title.zh)}</h1>${para(l.body)}${para(l.task)}`,
      })),
    ];
  }),
];

function swap(html: string, re: RegExp, to: string): string {
  if (!re.test(html)) throw new Error(`index.html 里找不到 ${re}`);
  return html.replace(re, () => to);
}

/** 用构建好的首页做模板，返回要多写的文件（文件名 → 内容） */
export function extraFiles(index: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PAGES) {
    let html = index;
    html = swap(html, /<title>[^<]*<\/title>/, `<title>${esc(p.title)}</title>`);
    html = swap(html, /(<meta\s+name="description"\s+content=")[^"]*"/, `<meta name="description" content="${esc(p.desc)}"`);
    html = swap(html, /<meta property="og:title" content="[^"]*"/, `<meta property="og:title" content="${esc(p.title)}"`);
    html = swap(html, /<meta property="og:description" content="[^"]*"/, `<meta property="og:description" content="${esc(p.desc)}"`);
    html = swap(html, /<link rel="canonical" href="[^"]*"/, `<link rel="canonical" href="${ORIGIN}${p.path}"`);
    if (p.body) html = swap(html, /<noscript>/, `<noscript><article>${p.body}</article>`);
    out[`${p.path.slice(1)}.html`] = html;
  }
  out['sitemap.xml'] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', ...PAGES.map((p) => p.path)].map((p) => `  <url><loc>${ORIGIN}${p}</loc></url>`).join('\n')}\n</urlset>\n`;
  // 房间、棋谱、个人页没有可搜的内容
  out['robots.txt'] = `User-agent: *\nDisallow: /api/\nDisallow: /r/\nDisallow: /g/\nDisallow: /records\nDisallow: /me\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;
  return out;
}
