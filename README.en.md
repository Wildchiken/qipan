<p align="center">
  <a href="https://shoutan.mostone.net">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/门面/en/home-dark.jpg">
      <img src="docs/门面/en/home-light.jpg" alt="The Shoutan home page: an ink landscape where six stops on the ridge are the six computer levels" width="100%">
    </picture>
  </a>
</p>

<h3 align="center">Gomoku and Go in your browser. No sign-up.</h3>

<p align="center">
  <a href="https://shoutan.mostone.net"><b>Play now →</b></a> &nbsp;·&nbsp; <a href="README.md">中文</a>
</p>

*Shoutan* (手谈, “hand talk”) is an old Chinese name for playing Go: a conversation held with the hands. Get five in a row in Gomoku and the game grows into a mountain, with the winning five standing on its ridge.

<p align="center">
  <img src="docs/门面/en/play.gif" alt="A game of Gomoku: five in a row grows into a mountain" width="32%">
  <img src="docs/门面/en/lab.jpg" alt="AI analysis: drag along the win-rate curve" width="32%">
  <img src="docs/门面/en/go.jpg" alt="Go home page, dark" width="32%">
</p>

- **Play the computer.** Six levels, from a beginner that slips up to a grandmaster you’ll rarely beat. Gomoku comes in freestyle or renju (with forbidden moves). Go on 9×9, 13×13 and 19×19, powered by KataGo.
- **Play people.** Send a friend a link, or get matched with a stranger.
- **Understand a game.** The computer points out good moves and blunders. Import a game record and try other moves from any point.
- **Learn from zero.** Thirteen short lessons and over 400 puzzles, with a new one every day.
- **Play anywhere.** Install it on your phone and play the computer offline.

## Run it yourself

Needs Node.js 22.18 or later. Then open http://localhost:8787.

```bash
npm install && npm run cf:dev
```

Deployment, tests and code layout are in the [developer notes](docs/开发说明.md) (in Chinese).

<sub>[AGPL-3.0](LICENSE): use and change it freely; if you run a modified version as a website for others, publish its source too. The Go engine comes from [KataGo](https://github.com/lightvector/KataGo); deep Gomoku analysis from [Rapfi](https://github.com/dotb1ue/rapfi) (GPL-3.0).</sub>
