<p align="center">
  <a href="https://shoutan.mostone.net">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/门面/zh/home-dark.jpg">
      <img src="docs/门面/zh/home-light.jpg" alt="手谈的首页：一幅水墨山水，山脊上的六个落脚点是电脑的六档难度" width="100%">
    </picture>
  </a>
</p>

<h3 align="center">不用登录，打开就能下的五子棋和围棋</h3>

<p align="center">
  <a href="https://shoutan.mostone.net"><b>开始下棋 →</b></a> &nbsp;·&nbsp; <a href="README.en.md">English</a>
</p>

古人把下棋叫「手谈」：不说话，用手交谈。五子棋连成五颗，这盘棋就长成一座山，赢的五颗子站在山脊上。

<p align="center">
  <img src="docs/门面/zh/play.gif" alt="一盘五子棋：连成五子，长成一座山" width="32%">
  <img src="docs/门面/zh/lab.jpg" alt="AI 分析：拖着胜率曲线看每一手" width="32%">
  <img src="docs/门面/zh/go.jpg" alt="围棋首页，深色" width="32%">
</p>

- **和电脑下**：六档难度，从会犯错的入门到几乎赢不了的宗师；五子棋可选自由规则或职业规则（有禁手）；围棋有 9、13、19 路，用的是 KataGo。
- **和人下**：发个链接约朋友，或者快速匹配一位陌生人。
- **看懂一盘棋**：电脑逐手指出好棋和败着；也能导入棋谱，从任意一手试别的下法。
- **从零学起**：十三课入门，四百多道题，每天一道新的。
- **随处能下**：装到手机桌面，断网也能和电脑下。

## 自己跑起来

需要 Node.js 22.18 以上。运行后打开 http://localhost:8787 。

```bash
npm install && npm run cf:dev
```

部署、测试和代码结构见[开发说明](docs/开发说明.md)。

<sub>[AGPL-3.0](LICENSE)：可以自由使用和修改；改过的版本做成网站给别人用，也要公开源代码。围棋电脑来自 [KataGo](https://github.com/lightvector/KataGo)，五子棋深度分析来自 [Rapfi](https://github.com/dotb1ue/rapfi)（GPL-3.0）。</sub>
