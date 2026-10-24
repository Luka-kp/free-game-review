# Free Game Review

A free, local alternative to chess.com's premium Game Review. It pulls your finished
games from chess.com's public API and analyses every move with Stockfish 19 running
in your browser — nothing is uploaded anywhere.

## Run it

On Windows, double-click **Start Free Game Review.bat**. It installs what's needed the first
time, starts the app and opens it in Brave (or your default browser). Keep its window open
while you use the app; close it to stop.

Or from a terminal:

```bash
npm install
npm run dev
```

Then open http://localhost:5173, type your chess.com username and pick a game.
You can also paste a chess.com game link (it's looked up in your last 3 months of games) or a full PGN.

### Optional: Chrome button

`extension/` is a tiny Chrome extension that adds a toolbar button. On a chess.com game page,
click it and the game opens straight in this app.

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder.
3. Pin it from the puzzle-piece menu. Keep `npm run dev` running while you use it.

## What you get

- **Move classifications** like chess.com: Brilliant, Great, Best, Excellent, Good, Book,
  Inaccuracy, Mistake, Miss, Blunder (and Forced).
- **Accuracy** for both players, plus a count of each move type (click a count to jump to those moves).
- **Coach card** for every move: what it was, the best move, and the engine's line.
- **Eval bar and eval graph** (click the graph to jump).
- **Explore**: drag any piece to try your own idea; the engine shows its top 3 lines live.
- **Retry mistakes**: replay the positions where you went wrong and find the better move.
- **Move sounds** recorded on a real wooden board for moves, captures, castling and checks,
  plus chimes for promotion, checkmate and Retry. Volume slider and mute next to the move buttons.
- Analysed games are cached, so reopening a review is instant.

Keyboard: ← / → step through moves, Home / End, `f` flips the board, Esc leaves explore/retry.

Analysis strength is picked on the home screen: Fast (depth 12), Standard (16), Deep (20).
Several engines run in parallel, so a typical 40-move game takes about 20–30 seconds on Standard.

## How moves are classified

Every position gets a Stockfish evaluation, converted to a win chance (0–100%). A move's
"loss" is how much win chance it gave up compared with the best move. The thresholds
follow what chess.com documents: Excellent < 2%, Good < 5%, Inaccuracy < 10%,
Mistake < 20%, Blunder ≥ 20%.

The special ones are heuristics, so they won't match chess.com exactly:

- **Book** — the position is in the lichess opening list (`data/openings`).
- **Brilliant** — a best or near-best move that newly offers a piece for less than it's worth
  (pieces that were already hanging don't count), keeps you at least equal, beats the quiet
  alternative, and wasn't needed just to stay completely winning.
- **Great** — the only good move: every alternative would have been a blunder (≥ 20% worse)
  and wouldn't leave you clearly winning. Obvious moves don't count: captures, check escapes,
  mates, promotions, and moving an attacked piece to safety.
- **Miss** — your opponent's mistake handed you a winning position and you let it go, without
  ending up losing (or worse than before their mistake) — those count as mistakes/blunders.

Accuracy is the average per-move accuracy, using lichess's curve with a steeper constant
fitted against chess.com's own accuracy numbers on a sample of games: most land within
1–3 points of chess.com's, occasionally ~5–7 off. chess.com's exact formula isn't public.

## Project layout

```
scripts/setup.mjs     copies Stockfish into public/engine and builds public/book.json (runs on npm install)
src/lib/engine.ts     UCI wrapper around the Stockfish web worker + parallel pool
src/lib/review.ts     classification, accuracy, PGN parsing
src/lib/chesscom.ts   chess.com public API
src/components/       board (chessground), review screen, panels, game list
```

## Credits

- Engine: [Stockfish](https://stockfishchess.org/) via [stockfish.js](https://github.com/nmrugg/stockfish.js) (GPLv3)
- Board: [chessground](https://github.com/lichess-org/chessground), rules: [chess.js](https://github.com/jhlywa/chess.js)
- Openings: [lichess chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Sounds in `public/sounds`: [Chess Puzzle Blitz SFX](https://freesound.org/people/el_boss/packs/30764/)
  by el_boss on Freesound (CC0)

Only use this on finished games — using an engine during a live game is against chess.com's fair-play rules.
