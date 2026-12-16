# Free Game Review

A free alternative to chess.com's premium Game Review, as an app for Windows and Android,
with an openings trainer and unlimited puzzles.
It pulls your finished games from chess.com's public API and analyses every move with
Stockfish 19 running on your own device. Nothing is uploaded anywhere.

The app is built with [Tauri](https://tauri.app): a Rust core runs Stockfish natively on all
CPU cores, remembers your settings and reviewed games, talks to chess.com and installs updates.
The screens are the React UI in `src/`.

## Downloads

| Platform | Download |
| --- | --- |
| **Windows** | [FreeGameReview-setup.exe](https://github.com/Luka-kp/free-game-review/releases/latest/download/FreeGameReview-setup.exe) |
| **Android** | [FreeGameReview.apk](https://github.com/Luka-kp/free-game-review/releases/latest/download/FreeGameReview.apk) |

Every version is on the [Releases](https://github.com/Luka-kp/free-game-review/releases) page.

## Updates

Each release is published both here and in
[Luka-kp/free-game-review-releases](https://github.com/Luka-kp/free-game-review-releases),
which installed apps check for updates and which holds only the installers and its front page
(`scripts/releases-readme.md`). Links there:

- Page: https://github.com/Luka-kp/free-game-review-releases/releases/latest
- Windows: https://github.com/Luka-kp/free-game-review-releases/releases/latest/download/FreeGameReview-setup.exe
- Android: https://github.com/Luka-kp/free-game-review-releases/releases/latest/download/FreeGameReview.apk

Each release also carries `latest.json`, which installed apps check a few seconds after starting
and every 6 hours. On Windows, **Update now** downloads, installs and restarts; on Android,
Android always asks the user to tap **Install**. Dev builds never update themselves.

The Windows installer isn't code-signed, so SmartScreen shows "Windows protected your PC" the
first time: **More info → Run anyway**.

### Publishing a new version

```bash
npm run release -- 1.0.1 "Faster reviews and a new board theme"
```

This bumps the version, builds the Windows installer and the Android APK, publishes them with
`latest.json` as a new release, and checks the download links work. The files also land in
`releases/<version>/`. Commit the version bump afterwards. Needs the GitHub CLI logged in
(`gh auth login`).

### Signing keys: back them up

`C:\Users\<you>\.free-game-review` holds the signing keys, created on this PC and never
committed. **Back it up.** Without `updater.key`, installed Windows apps won't accept new
updates; without `android-release.jks`, Android refuses to install an update over the
existing app.

| File | What it is |
| --- | --- |
| `updater.key` / `.pub` | Signs Windows updates; the public half is in `tauri.conf.json` |
| `android-release.jks`, `android-signing.properties` | Signs the Android APK |

## Developing

Needs Node.js, Rust (`rustup`), and the Visual Studio C++ Build Tools. For Android also
Android Studio's SDK with the NDK, plus `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` (Android
Studio's `jbr` folder).

```bash
npm install          # also downloads Stockfish builds and the opening book
npm run app          # desktop app with hot reload
npm run android      # on a connected phone (USB debugging on)
npm run dev          # just the UI in a browser, using the slower WebAssembly engine
```

### Browser button

`extension/` is a small Chrome/Brave extension that adds a toolbar button. On a chess.com
game page, click it and the game opens in the installed app (the browser asks once whether to
allow opening Free Game Review).

1. Open `chrome://extensions` (or `brave://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Pin it from the puzzle-piece menu.

## What you get

- **Move classifications** like chess.com: Brilliant, Great, Best, Excellent, Good, Book,
  Inaccuracy, Mistake, Miss, Blunder (and Forced).
- **Accuracy** for both players, plus a count of each move type (click a count to jump to those moves).
- **Coach card** for every move: what it was, the best move, and the engine's line.
- **Eval bar and eval graph** (click the graph to jump).
- **Explore**: drag any piece to try your own idea; the engine shows its top 3 lines live.
- **Retry mistakes**: replay the positions where you went wrong and find the better move.
- **Openings**: 134 openings with almost 4,000 variations, from the Queen's Gambit to the Alien
  Gambit. Each has a skill level and its main idea in plain words, and the common ones also have
  plans, traps and explained moves. Search by name (typos are fine) or by moves. *Learn* walks
  you through a line, *Practice* asks you to play it from memory, and afterwards you can play on
  with the engine.
- **From a game to its opening**: the review has a **Learn this opening** button that opens the
  variation you played and marks where your game left it.
- **Your own openings**: play the moves, give them a name, and share them as text.
- **Puzzles**: three new ones every day and as many more as you like, in six levels from
  mate in one to seeing four or more moves ahead. Pick a kind (forks, pins, sacrifices…) if you want.
- **Move sounds** recorded on a real wooden board, with volume in Settings.
- Analysed games are kept, so reopening a review is instant. Your username, strength and
  sound settings are remembered.

Keyboard: ← / → step through moves, Home / End, `f` flips the board, Esc leaves explore/retry.

Analysis strength is in Settings: Fast (depth 12), Standard (16), Deep (20). With the native
engine a 50-move game takes about 10 seconds on Standard on an 8-core PC.

## How moves are classified

Every position gets a Stockfish evaluation, converted to expected points (0–100%) for
a player of the mover's rating: like chess.com, the same engine swing costs a 750-rated
player less than a master. A move's "loss" is how many expected points it gave up. The
thresholds follow what chess.com documents: Excellent < 2%, Good < 5%, Inaccuracy < 10%,
and a Mistake from there up.

chess.com doesn't publish its rating curve or its rules. Both are fitted here to
chess.com's own reviews of two long games between 700–800 rated players (246 moves,
read move by move): the app gives the same label on about 60% of them, and most of the
rest are Best, Excellent and Good trading places because the engines differ. The slope
towards stronger players is an estimate. Games without ratings are treated as 1500.

Moves that cost 10% or more are sorted by what happened, not only by size, which is what
those reviews show chess.com doing:

- **Blunder**: costs 20% or more *and* loses material outright (more than a pawn once the
  exchanges in the engine's line are done) or walks into a forced mate.
- **Miss**: a chance went begging. You had a mate and let it go; or the best move was a
  capture in a game you were at least equal in; or your opponent's last move handed you
  something and you handed it back, ending up about where you were before it.
- **Mistake**: everything else, however large. Throwing away a won position without
  losing material is a Mistake, not a Blunder.

The other special ones are heuristics too:

- **Book**: the position is in the lichess opening list (`data/openings`).
- **Brilliant**: a best or near-best move that newly offers a piece for less than it's worth
  (pieces that were already hanging don't count), keeps you at least equal, beats the quiet
  alternative, and wasn't needed just to stay completely winning.
- **Great**: the best move when you aren't losing and it is the only good one (the
  runner-up gives away a real share of the game), or the one clearly best way to take a
  piece the opponent's mistake left hanging. Trading back, mates, promotions and simply
  taking something worth at least as much as the taker don't count.

Accuracy starts from a per-move accuracy (lichess's curve on rating-aware expected points,
with a steeper constant), and a game's number is halfway between the plain average of
its moves and their harmonic mean, which bad moves pull down much harder. It was fitted
against chess.com's own accuracy for 24 games between ~700-rated players (2.9 points off
on average) and checked on 12 more it had not seen (4.3 off). chess.com itself
moves by about 3 points between two reviews of the same game. For much stronger players
it is an estimate; chess.com's exact formula isn't public.

## Adding openings

The easiest way needs no code: make it in the app, press **Share**, and put the text in
[`data/community`](data/community/README.md).

The full guides are in `data/library/white.mjs` and `black.mjs`. An entry has:

| Field | What it is |
| --- | --- |
| `id`, `name`, `aka` | Its id, its name, and other names people search for |
| `match` | Names in the lichess list (`data/openings`) whose variations belong here |
| `side` | `'w'` or `'b'`: who plays it |
| `level` | 1 beginner, 2 intermediate, 3 advanced |
| `popular` | 0–100, the order in the list; below 35 it only shows with the rare openings or in a search |
| `gambit` | `true` for gambits |
| `idea`, `plans`, `watch` | The main idea, what to aim for, what to look out for |
| `lines` | Variations to learn: `name`, `note`, and `moves` as PGN with `{comments}` |

Then run:

```bash
npm run openings                 # checks every move and builds public/openings.json
node scripts/opening-evals.mjs   # optional: Stockfish's verdict on the new final positions
```

## Project layout

```
src/                  the UI (React): screens in components/, logic in lib/
src/lib/review.ts     classification, accuracy, PGN parsing
src/lib/engine.ts     picks the native engine (app) or WebAssembly (browser)
src/lib/library.ts    the openings: search, your own lines, finding a game's opening
src/lib/puzzles.ts    puzzle levels, the daily puzzles, streaks
data/library/         the opening guides; data/community/ holds contributed openings
public/puzzles/       29,363 puzzles in six levels
src-tauri/src/        the Rust core
  engine.rs           Stockfish processes over UCI: review pool + live analysis
  store.rs            settings and analysed games in the app data folder
  net.rs              chess.com API
  update.rs           auto-updates from the public releases repo (Windows / Android)
  mobile.rs           Android bridge to FgrPlugin.kt (engine folder, APK installer)
src-tauri/gen/android Android project (FgrPlugin.kt, signing, packaging)
scripts/setup.mjs     runs on npm install: web engine, opening book, native engines
scripts/openings.mjs  builds the opening book and library (runs before dev and build)
scripts/puzzles.mjs   picks the puzzles out of the lichess puzzle database
scripts/release.mjs   builds and publishes a new version
scripts/releases-readme.md  front page of the public releases repo
```

## Credits

- Engine: [Stockfish](https://stockfishchess.org/) 19 (GPLv3), native builds from
  [official-stockfish](https://github.com/official-stockfish/Stockfish), WebAssembly build via
  [stockfish.js](https://github.com/nmrugg/stockfish.js)
- Board: [chessground](https://github.com/lichess-org/chessground), rules: [chess.js](https://github.com/jhlywa/chess.js)
- Openings: [lichess chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Puzzles: [lichess puzzle database](https://database.lichess.org/#puzzles) (CC0)
- Fonts: Figtree and Bricolage Grotesque (SIL Open Font License)
- Sounds in `public/sounds`: [Chess Puzzle Blitz SFX](https://freesound.org/people/el_boss/packs/30764/)
  by el_boss on Freesound (CC0)

Only use this on finished games. Using an engine during a live game is against chess.com's fair-play rules.

## License

Free Game Review is free software under the [GNU General Public License v3.0](LICENSE), the same
license as the Stockfish engine it ships with.
