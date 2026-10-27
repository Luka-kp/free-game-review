# Free Game Review

A free alternative to chess.com's premium Game Review, as an app for Windows and Android.
It pulls your finished games from chess.com's public API and analyses every move with
Stockfish 19 running on your own device. Nothing is uploaded anywhere.

The app is built with [Tauri](https://tauri.app): a Rust core runs Stockfish natively on all
CPU cores, remembers your settings and reviewed games, talks to chess.com and installs updates.
The screens are the React UI in `src/`.

## Installing

Send people the files from `releases/<version>/` (made by the release script below):

- **Windows:** `FreeGameReview-<version>-setup.exe`. It installs for the current user, no admin
  needed. The installer isn't code-signed, so Windows SmartScreen shows "Windows protected your
  PC" the first time: click **More info → Run anyway**.
- **Android:** `FreeGameReview-<version>.apk`. Opening it asks to allow installing apps from
  that source (the browser or file manager) once.

After that, the app updates itself: it checks a few seconds after starting and every 6 hours.
On Windows, **Update now** downloads, installs and restarts. On Android, Android always asks
the user to tap **Install**.

## Updates are private

Releases go to the private repo **Luka-kp/free-game-review-updates**, not this one. Its
`latest.json` names the newest version and where the installer and APK are. The app reads it
with a fine-grained GitHub key that can only *read* that one repo; the key is built into
release builds. Anyone who has the app could dig that key out, but it only gives access to the
installers they already have.

### One-time setup on the release PC

1. Install the GitHub CLI (`winget install GitHub.cli`) and log in: `gh auth login`.
2. Create the app's read-only key at GitHub → Settings → Developer settings → Fine-grained
   tokens → **Generate new token**:
   - Repository access: **Only select repositories** → `free-game-review-updates`
     (create the private repo first, or let the release script create it, then come back).
   - Permissions: **Contents: Read-only**. Nothing else.
   - Expiration: the longest you're comfortable with. When it expires, installed apps stop
     seeing updates, so ship a release with a fresh key before then.
3. Save the token in `C:\Users\<you>\.free-game-review\update-token.txt`.

That folder also holds the signing keys, created on this PC. **Back it up.** Without
`updater.key`, installed Windows apps won't accept new updates; without
`android-release.jks`, Android refuses to install an update over the existing app.

| File | What it is |
| --- | --- |
| `updater.key` / `.pub` | Signs Windows updates; the public half is in `tauri.conf.json` |
| `android-release.jks`, `android-signing.properties` | Signs the Android APK |
| `update-token.txt` | The app's read-only key for the updates repo |

### Publishing a new version

```bash
npm run release -- 1.0.1 "Faster reviews and a new board theme"
```

This bumps the version, builds the Windows installer and the Android APK, uploads both to
the updates repo and points `latest.json` at them. Commit the version bump afterwards.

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

Dev builds never update themselves (they don't have the key).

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
- **Move sounds** recorded on a real wooden board, with volume in Settings.
- Analysed games are kept, so reopening a review is instant. Your username, strength and
  sound settings are remembered.

Keyboard: ← / → step through moves, Home / End, `f` flips the board, Esc leaves explore/retry.

Analysis strength is in Settings: Fast (depth 12), Standard (16), Deep (20). With the native
engine a 50-move game takes about 10 seconds on Standard on an 8-core PC.

## How moves are classified

Every position gets a Stockfish evaluation, converted to a win chance (0–100%). A move's
"loss" is how much win chance it gave up compared with the best move. The thresholds
follow what chess.com documents: Excellent < 2%, Good < 5%, Inaccuracy < 10%,
Mistake < 20%, Blunder ≥ 20%.

The special ones are heuristics, so they won't match chess.com exactly:

- **Book**: the position is in the lichess opening list (`data/openings`).
- **Brilliant**: a best or near-best move that newly offers a piece for less than it's worth
  (pieces that were already hanging don't count), keeps you at least equal, beats the quiet
  alternative, and wasn't needed just to stay completely winning.
- **Great**: the only good move. Every alternative would have been a blunder (≥ 20% worse)
  and wouldn't leave you clearly winning. Obvious moves don't count: captures, check escapes,
  mates, promotions, and moving an attacked piece to safety.
- **Miss**: your opponent's mistake handed you a winning position and you let it go, without
  ending up losing (or worse than before their mistake), which count as mistakes/blunders.

Accuracy is the average per-move accuracy, using lichess's curve with a steeper constant
fitted against chess.com's own accuracy numbers on a sample of games: most land within
1–3 points of chess.com's, occasionally ~5–7 off. chess.com's exact formula isn't public.

## Project layout

```
src/                  the UI (React): screens in components/, logic in lib/
src/lib/review.ts     classification, accuracy, PGN parsing
src/lib/engine.ts     picks the native engine (app) or WebAssembly (browser)
src-tauri/src/        the Rust core
  engine.rs           Stockfish processes over UCI: review pool + live analysis
  store.rs            settings and analysed games in the app data folder
  net.rs              chess.com API
  update.rs           private auto-updates (Windows installer / Android APK)
  mobile.rs           Android bridge to FgrPlugin.kt (engine folder, APK installer)
src-tauri/gen/android Android project (FgrPlugin.kt, signing, packaging)
scripts/setup.mjs     runs on npm install: web engine, opening book, native engines
scripts/release.mjs   builds and publishes a new version
```

## Credits

- Engine: [Stockfish](https://stockfishchess.org/) 19 (GPLv3), native builds from
  [official-stockfish](https://github.com/official-stockfish/Stockfish), WebAssembly build via
  [stockfish.js](https://github.com/nmrugg/stockfish.js)
- Board: [chessground](https://github.com/lichess-org/chessground), rules: [chess.js](https://github.com/jhlywa/chess.js)
- Openings: [lichess chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Fonts: Figtree and Bricolage Grotesque (SIL Open Font License)
- Sounds in `public/sounds`: [Chess Puzzle Blitz SFX](https://freesound.org/people/el_boss/packs/30764/)
  by el_boss on Freesound (CC0)

Only use this on finished games. Using an engine during a live game is against chess.com's fair-play rules.
