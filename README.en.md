<p align="center"><img src="docs/门面/banner.jpg" alt="Shoutan: Gomoku & Go, no sign-up, open and play" width="100%"></p>

<p align="center">
  <b>Shoutan</b> (手谈, "hand talk", a classical name for playing Go): no-login web Gomoku and Go · open the page and play, with precise stone placement on phones<br>
  <a href="https://shoutan.mostone.net"><b>Play online</b></a> · <a href="README.md">中文</a> · ink-painting look · Chinese / English · light / dark
</p>

<p align="center">
  <img src="docs/门面/play.gif" alt="A game of Gomoku: moves, five in a row, the finished game becomes a mountain" width="300">
</p>

| Home (phone) | Game over | Capture Go (dark) | Game review |
|:-:|:-:|:-:|:-:|
| <img src="docs/门面/m-home-light.jpg" width="200"> | <img src="docs/门面/m-game-end-light.jpg" width="200"> | <img src="docs/门面/m-go-dark.jpg" width="200"> | <img src="docs/门面/m-analysis-light.jpg" width="200"> |

<p align="center">
  <img src="docs/门面/d-home-light.jpg" alt="Home on desktop" width="49%">
  <img src="docs/门面/d-game-dark.jpg" alt="Game on desktop (dark)" width="49%">
</p>

> The screenshots show the Chinese interface; switch to English with the button at the top of the home page.

## What you can do

**Gomoku (five in a row)**
- Play the computer: five levels. The engine runs in your browser, not on the server.
- Play a friend: send a link and they join by opening it. Clocks, takebacks, draw offers and rematches; a third visitor watches.
- Quick match: play a stranger, paired by a local rating, under renju rules (forbidden moves plus the Swap2 opening).
- Game review: the computer marks good moves, doubtful moves and blunders, draws a win-rate curve, and lets you try alternatives from any move.
- AI analysis: set up any position, or import a game (one you played, a share link, an SGF file or coordinates), drag along its win-rate curve and try other moves from any point. Works for full Go too.
- Game links and share images: the whole game is encoded in the link. The server stores nothing, so links never expire.

**Capture Go** (the beginner's way into Go: first to capture the agreed number of stones wins)
- 7×7 and 9×9 boards; first to capture 1, 3 or 5 stones.
- Play the computer (three levels), a friend by link, or two players on one screen.
- Liberty hints: groups with one liberty left get an ink ring and their last liberty a dashed circle; before you move it tells you how many stones the move would capture.

**Full Go** (Chinese area scoring, komi 7.5)
- 9×9, 13×13 and 19×19; play the computer (the KataGo network running in your browser, four levels) or two players on one screen.
- Two passes end the game; the computer marks dead stones first and you can tap to fix them. Territory is drawn on the board.
- Game review: the computer estimates win rate and score for every position, marks good moves, doubtful moves and mistakes with a suggested move, and lets you try alternatives.
- About 8 MB downloads the first time; after that it works offline.

## Tech

- Front end: Vite and plain TypeScript, no UI framework.
- Back end: one Cloudflare Worker. Online rooms and the matchmaking lobby are Durable Objects with SQLite storage, and it all runs on the free plan.
- Tests: Vitest unit tests plus online smoke-test scripts.
- The screenshots and the GIF above are taken automatically by `scripts/readme-shots.mjs` with a headless browser. The banner, icons and share image come from `scripts/ink/icons.mjs`.

## Run it locally

Needs Node.js 22.18 or later (scripts run `.ts` files directly).

```bash
npm install
```

The whole site, web pages and online server, at http://localhost:8787:

```bash
npm run cf:dev
```

```bash
npm test
```

Deploying to Cloudflare (`npx wrangler login`, then `npm run deploy`) and the rest of the developer notes are in the [Chinese README](README.md).

## License

[AGPL-3.0](LICENSE). You may use, change and host it yourself. If you run a modified version as a website for others, you must publish your modified source code as well.
