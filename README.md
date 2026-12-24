<p align="center"><img src="docs/门面/banner.jpg" alt="手谈：五子棋和围棋，免登录，打开就下" width="100%"></p>

<p align="center">
  <b>手谈</b>：免登录的网页五子棋和围棋 · 打开就能下，手机上也能准确落子<br>
  <a href="https://shoutan.mostone.net"><b>在线试玩</b></a> · <a href="README.en.md">English</a> · 水墨画风 · 中英双语 · 浅色 / 深色
</p>

<p align="center">
  <img src="docs/门面/play.gif" alt="一盘五子棋：落子、五连、终局成山" width="300">
</p>

| 手机首页 | 终局 | 吃子围棋（深色） | 复盘分析 |
|:-:|:-:|:-:|:-:|
| <img src="docs/门面/m-home-light.jpg" width="200"> | <img src="docs/门面/m-game-end-light.jpg" width="200"> | <img src="docs/门面/m-go-dark.jpg" width="200"> | <img src="docs/门面/m-analysis-light.jpg" width="200"> |

<p align="center">
  <img src="docs/门面/d-home-light.jpg" alt="电脑首页" width="49%">
  <img src="docs/门面/d-game-dark.jpg" alt="电脑对局页（深色）" width="49%">
</p>

## 能做什么

**五子棋**
- 和电脑下：五档难度，电脑在浏览器里算，不占服务器。
- 约朋友下：发一个链接，对方点开就能下；可以计时、悔棋、求和、再来一局，第三个人打开是观战。
- 快速匹配：和陌生人下一盘，按本机等级分配对，用职业规则（禁手 + Swap2 开局）。没人时可以先和电脑下，配上了自动进入对局。
- 备份：名字、棋谱、做题进度可以导出成一个文件，换手机时恢复。
- 复盘分析：电脑逐手评好棋、疑问手、败着，画胜率曲线，可以在任意一步试下。
- AI 分析：空棋盘随便摆（黑白轮流，或者只放一种颜色），电脑一直算谁占优、下一手最好的三个点。也能导入一盘棋（下过的棋、分享链接、SGF 棋谱、坐标），拖着胜率曲线逐手看，从中间任意一手试别的下法。
- 棋谱链接和分享图：整盘棋编进链接里，服务器不存任何东西，链接永远有效。

**吃子**（围棋的入门玩法，先吃够约定子数的赢；没下过围棋的人会先看到它）
- 7 路、9 路棋盘，先吃 1、3 或 5 子获胜。
- 和电脑下（入门、普通、进阶三档）、约朋友下、同屏双人。
- "看气"提示：只剩一口气的子画一圈墨线，那口气画虚线圈；落子前提示"这里能提掉几子"。

**围棋**（中国规则数子，黑贴 7.5 目）
- 9、13、19 路；和电脑下（KataGo 网络在浏览器里跑，五档；最低一档会提子、会逃跑的新手就有机会赢）、约朋友下、同屏双人。
- 双方连着停一手终局，电脑先判死子，点一下可以改（约朋友下时要两边都确认，谈不拢就接着下）；地盘直接画在棋盘上。
- 复盘分析：电脑逐个局面估胜率和目差，标出好棋、疑问手、恶手和推荐点，可以试下。
- AI 分析：9/13/19 路随便摆，KataGo 边搜边给胜率、目差、推荐点，还能看双方地盘；同样能导入棋谱，让子棋也行。
- 第一次用要下载约 8 MB，之后断网也能下。

**做题和学棋**
- 每日一题，外加 410 道从易到难的题：五子棋冲四取胜、防守，围棋吃子、逃子。
- 下错时摆出白棋怎么化解；解开后一手一手往回看，每一手一句说明。
- 错题本：做错或看过答案的自动记下，一次做对就移出。
- 入门教程：五子棋五课；围棋八课，从提子一直讲到围地、做活、停一手和数地盘。另有规则说明。

**像 App 一样用**
- 可以安装到手机桌面或电脑；断网也能打开、和电脑下、做题、看棋谱。

## 技术

- 前端：Vite + 原生 TypeScript，没有用界面框架。
- 后端：一个 Cloudflare Worker，联机房间和匹配大厅是 Durable Object（SQLite 存储），免费计划就能跑。
- 测试：Vitest 单元测试，外加联机冒烟测试脚本。
- 字体是自己托管的裁剪版。文案用了新字就跑 `python3 scripts/build-fonts.py` 补上（测试会提醒）；首页用的字单独一个小包，字表在 `scripts/home-chars.json`。
- README 里的截图和动图由 `scripts/readme-shots.mjs` 用无头浏览器自动拍摄，横幅、图标和分享图由 `scripts/ink/icons.mjs` 生成。

## 本机运行

需要 Node.js 22.18 或更高版本（脚本直接运行 `.ts` 文件）。

```bash
npm install
```

完整运行（网页 + 联机服务器，打开 http://localhost:8787）：

```bash
npm run cf:dev
```

只改界面时可以用热更新（http://localhost:5173）。要联机的话，同时开着上面的 `cf:dev`，`/api` 会转发过去：

```bash
npm run dev
```

## 测试

单元测试（规则、棋形识别、AI 必胜/必防局面）：

```bash
npm test
```

AI 档位自对弈（参数：A 档 B 档 盘数 随机种子）：

```bash
node scripts/selfplay.ts 5 4 6 7
```

联机冒烟测试（先开着 `npm run cf:dev`；地址可以作为参数传入）：

```bash
node scripts/room-smoke.ts
```

```bash
node scripts/match-smoke.ts
```

一个人测"约朋友下"：在网页上生成链接，把房间号（链接最后一段）交给陪练机器人，它会坐进空位当对手：

```bash
node scripts/room-bot.ts <房间号> 2
```

## 五子棋电脑的自测结果

2026-12-18 自对弈（开局随机 3 手，双方轮换先后手）：

| 对局 | 胜负 |
|---|---|
| 2 档 对 1 档 | 8 : 2 |
| 3 档 对 2 档 | 9 : 0，和 1 |
| 4 档 对 3 档 | 7 : 1 |
| 5 档 对 3 档 | 6 : 0 |
| 5 档 对 4 档 | 5 : 1 |

每步用时：5 档平均约 0.47 秒、最长约 2.2 秒；4 档平均 0.02 秒、最长约 0.2 秒；1 到 3 档几毫秒。电脑落子前有一小段刻意的停顿，不然显得太突兀。

AI 在浏览器的 Web Worker 里运行，不占服务器。做法：

- 9 格窗口的棋形表（6561 种）。
- 逐点增量更新棋形。
- 带置换表的 α-β 搜索。
- 连续冲四（VCF）搜索，并检查对方是否有 VCF。
- 低档位是会犯错的贪心算法，适合新手。

## 目录

```
src/
  game/               五子棋规则（自由规则、禁手）、棋谱链接编码
  ai/                 五子棋电脑：棋形表、搜索、五个档位、逐手分析
  go/                 围棋：规则和数子、吃子玩法的电脑、首页、对局、分析；katago/ 是 KataGo 网络和搜索
  puzzles/            题库、做题判定、逐手讲解、教程和规则正文
  store/              存在本机的东西：设置、棋谱、做题进度、备份、安装
  ui/                 界面：棋盘、首页、对局页、棋谱、分享图
  modes/              玩法：人机、同屏、联机、匹配、棋谱回放
  shared/             联机消息格式、房间规则（纯函数，服务器和测试共用）、等级分
  i18n.ts             中英文文案
worker/
  index.ts            Cloudflare Worker 入口：/api 转给房间和匹配大厅，其余是静态页面
  room.ts             对局房间（Durable Object）
  lobby.ts            快速匹配大厅（Durable Object）
tests/                单元测试
scripts/              自对弈、联机冒烟测试、陪练机器人、出题；构建时用的离线缓存模板和各页 HTML
docs/                 功能清单、围棋计划、设计稿
```

联机没有账号。每个浏览器第一次打开时生成一个随机编号，存在本机，用来认座位。房间三天没人用会自动清掉。

## 部署到 Cloudflare

整站是一个 Cloudflare Worker：静态页面、联机服务器和对局房间都在里面。Workers 免费计划就能跑，免费计划只能用 SQLite 存储的 Durable Object，配置里已经设好。

```bash
npx wrangler login
```

```bash
npm run deploy
```

线上地址是 https://shoutan.mostone.net（`wrangler.jsonc` 里的 `routes` 绑定的自定义域名）。自己部署时，把 `routes` 换成你的域名或删掉，删掉后地址是 `https://<name>.<你的账号子域>.workers.dev`。

## 许可证

[AGPL-3.0](LICENSE)。可以自由使用、修改、自己部署；如果把修改后的版本做成网站给别人用，也要公开修改后的源代码。

用到的第三方东西：

- 完整围棋的电脑用 [KataGo](https://github.com/lightvector/KataGo) 的 g170 b6c96 网络（作者 David J. Wu，网络权重 CC0）。`public/models/kata-b6c96.onnx` 是用 `scripts/katago/convert.py` 从官方 `.bin.gz` 转出来的；输入特征和网络结构照 KataGo 的源码（MIT）重写成 TypeScript，在 `src/go/katago/`。
- 在浏览器里跑网络用 [onnxruntime-web](https://github.com/microsoft/onnxruntime)（MIT）。
