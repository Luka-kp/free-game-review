// Native Stockfish, run as a separate process and driven over UCI: a pool of
// single-threaded engines that review a whole game in parallel, plus one
// multi-threaded engine for live analysis while exploring or retrying.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{mpsc, Mutex, OnceCell};

/// Engine score from White's point of view, same shape as the UI's `Score`:
/// for mates `cp` is ±100000 so sorting and sign checks still work.
#[derive(Serialize, Clone, Copy, Debug)]
pub struct Score {
    cp: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    mate: Option<i32>,
}

#[derive(Serialize, Clone, Debug)]
pub struct EngineLine {
    #[serde(rename = "move")]
    mv: String,
    pv: Vec<String>,
    score: Score,
    depth: u32,
}

#[derive(Deserialize, Clone, Copy, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    depth: u32,
    multi_pv: u32,
    movetime: Option<u32>,
}

#[derive(Serialize, Clone)]
pub struct EngineInfo {
    native: bool,
    name: String,
    workers: usize,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BatchEvent {
    Result { index: usize, lines: Vec<EngineLine> },
    Done,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LiveEvent {
    Info { id: u64, lines: Vec<EngineLine> },
    /// `lines` is None when the search was cancelled.
    Done { id: u64, lines: Option<Vec<EngineLine>> },
}

// --- One engine process ------------------------------------------------------

struct Uci {
    _child: Child,
    stdin: ChildStdin,
    out: mpsc::UnboundedReceiver<String>,
    multi_pv: u32,
    name: String,
}

impl Uci {
    async fn start(path: &Path, threads: usize, hash_mb: usize) -> io::Result<Self> {
        let mut cmd = Command::new(path);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console popping up
        let mut child = cmd.spawn()?;
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let (tx, out) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });

        let mut uci = Uci { _child: child, stdin, out, multi_pv: 1, name: String::new() };
        uci.send("uci").await?;
        loop {
            let line = uci.recv_timeout(Duration::from_secs(20)).await?;
            if let Some(name) = line.strip_prefix("id name ") {
                uci.name = name.to_string();
            } else if line.starts_with("uciok") {
                break;
            }
        }
        uci.send(&format!("setoption name Threads value {threads}")).await?;
        uci.send(&format!("setoption name Hash value {hash_mb}")).await?;
        uci.send("isready").await?;
        while !uci.recv_timeout(Duration::from_secs(20)).await?.starts_with("readyok") {}
        Ok(uci)
    }

    async fn send(&mut self, cmd: &str) -> io::Result<()> {
        self.stdin.write_all(cmd.as_bytes()).await?;
        self.stdin.write_all(b"\n").await?;
        self.stdin.flush().await
    }

    async fn recv(&mut self) -> io::Result<String> {
        self.out.recv().await.ok_or_else(|| io::Error::new(io::ErrorKind::BrokenPipe, "engine exited"))
    }

    async fn recv_timeout(&mut self, limit: Duration) -> io::Result<String> {
        tokio::time::timeout(limit, self.recv())
            .await
            .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "engine did not answer"))?
    }

    async fn go(&mut self, fen: &str, opts: SearchOptions) -> io::Result<()> {
        if opts.multi_pv != self.multi_pv {
            self.multi_pv = opts.multi_pv;
            self.send(&format!("setoption name MultiPV value {}", opts.multi_pv)).await?;
        }
        self.send(&format!("position fen {fen}")).await?;
        let cap = opts.movetime.map(|t| format!(" movetime {t}")).unwrap_or_default();
        self.send(&format!("go depth {}{cap}", opts.depth)).await
    }

    /// Search one position to the end and return the top lines.
    async fn search(&mut self, fen: &str, opts: SearchOptions) -> io::Result<Vec<EngineLine>> {
        self.go(fen, opts).await?;
        let white = white_to_move(fen);
        let mut lines = BTreeMap::new();
        loop {
            let line = self.recv().await?;
            if line.starts_with("bestmove") {
                return Ok(lines.into_values().collect());
            }
            if let Some((k, l)) = parse_info(&line, white) {
                lines.insert(k, l);
            }
        }
    }
}

fn white_to_move(fen: &str) -> bool {
    fen.split(' ').nth(1) != Some("b")
}

/// Parse an `info ... pv ...` line. Bounded (interim) scores are skipped.
fn parse_info(line: &str, white_to_move: bool) -> Option<(u32, EngineLine)> {
    if !line.starts_with("info") || !line.contains(" pv ") {
        return None;
    }
    let t: Vec<&str> = line.split(' ').collect();
    let (mut depth, mut multipv, mut score, mut pv) = (0, 1, None, Vec::new());
    let sign = if white_to_move { 1 } else { -1 };
    let mut i = 0;
    while i < t.len() {
        match t[i] {
            "depth" => {
                depth = t.get(i + 1)?.parse().ok()?;
                i += 1;
            }
            "multipv" => {
                multipv = t.get(i + 1)?.parse().ok()?;
                i += 1;
            }
            "score" => {
                let kind = *t.get(i + 1)?;
                let v: i32 = t.get(i + 2)?.parse::<i32>().ok()? * sign;
                if matches!(t.get(i + 3), Some(&"lowerbound") | Some(&"upperbound")) {
                    return None;
                }
                score = Some(if kind == "mate" {
                    Score { cp: if v > 0 { 100_000 } else { -100_000 }, mate: Some(v) }
                } else {
                    Score { cp: v, mate: None }
                });
                i += 2;
            }
            "pv" => {
                pv = t[i + 1..].iter().map(|s| s.to_string()).collect();
                break;
            }
            _ => {}
        }
        i += 1;
    }
    let score = score?;
    let mv = pv.first()?.clone();
    Some((multipv, EngineLine { mv, pv, score, depth }))
}

// --- Shared state --------------------------------------------------------------

/// Live requests carry ids that only grow. Stop and analyze calls can reach us
/// in either order, so the newest id wins and older ones are ignored.
enum LiveCmd {
    Analyze { id: u64, fen: String, opts: SearchOptions, channel: Channel<LiveEvent> },
    Stop { id: u64 },
}

impl LiveCmd {
    fn id(&self) -> u64 {
        match self {
            LiveCmd::Analyze { id, .. } | LiveCmd::Stop { id } => *id,
        }
    }
}

pub struct Engines {
    info: OnceCell<(Option<PathBuf>, EngineInfo)>,
    pool: Mutex<Vec<Uci>>,
    batch_lock: Mutex<()>,
    batch_cancel: std::sync::Mutex<Option<(u32, Arc<AtomicBool>)>>,
    live: std::sync::Mutex<Option<mpsc::UnboundedSender<LiveCmd>>>,
}

impl Default for Engines {
    fn default() -> Self {
        Engines {
            info: OnceCell::new(),
            pool: Mutex::new(Vec::new()),
            batch_lock: Mutex::new(()),
            batch_cancel: std::sync::Mutex::new(None),
            live: std::sync::Mutex::new(None),
        }
    }
}

fn cores() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2)
}

/// Engines for reviewing a game: one per logical core, leaving two free so the
/// UI stays smooth. Each costs ~60 MB (they share Stockfish's network in
/// memory). Phones stop at six: a review is a short burst, and the wait
/// matters more there than the heat.
fn pool_size() -> usize {
    let max = if cfg!(target_os = "android") { 6 } else { 12 };
    cores().saturating_sub(2).clamp(1, max)
}

/// Hands a game's positions to the review engines. Each engine gets a run of
/// consecutive positions and works through it from the end: the search of a
/// position then finds the line that was played already in its hash table,
/// which saves about a fifth of the work. An engine that runs out takes the
/// earlier half of the longest run left, so slow cores don't hold things up.
struct Runs(std::sync::Mutex<Vec<(usize, usize)>>);

impl Runs {
    fn new(positions: usize, engines: usize) -> Self {
        let runs = (0..engines).map(|k| (positions * k / engines, positions * (k + 1) / engines)).collect();
        Runs(std::sync::Mutex::new(runs))
    }

    fn next(&self, engine: usize) -> Option<usize> {
        let mut runs = self.0.lock().unwrap();
        if runs[engine].0 == runs[engine].1 {
            let (victim, &(lo, hi)) = runs.iter().enumerate().max_by_key(|(_, r)| r.1 - r.0)?;
            if lo == hi {
                return None;
            }
            let mid = if hi - lo == 1 { hi } else { lo + (hi - lo) / 2 };
            runs[victim] = (mid, hi);
            runs[engine] = (lo, mid);
        }
        runs[engine].1 -= 1;
        Some(runs[engine].1)
    }
}

fn live_threads() -> usize {
    let max = if cfg!(target_os = "android") { 2 } else { 4 };
    (cores() / 2).clamp(1, max)
}

fn engine_path(app: &AppHandle) -> Option<PathBuf> {
    if std::env::var_os("FGR_NO_NATIVE_ENGINE").is_some() {
        return None;
    }
    #[cfg(target_os = "android")]
    let path = crate::mobile::native_lib_dir(app)?.join("libstockfish.so");
    #[cfg(not(target_os = "android"))]
    let path = {
        let _ = app;
        let exe = std::env::current_exe().ok()?;
        exe.parent()?.join(if cfg!(windows) { "stockfish.exe" } else { "stockfish" })
    };
    path.exists().then_some(path)
}

impl Engines {
    /// Find and start the bundled engine once. If it can't run here, the UI
    /// falls back to the slower WebAssembly engine.
    async fn info(&self, app: &AppHandle) -> &(Option<PathBuf>, EngineInfo) {
        self.info
            .get_or_init(|| async {
                let unavailable = || (None, EngineInfo { native: false, name: String::new(), workers: 0 });
                let Some(path) = engine_path(app) else { return unavailable() };
                match Uci::start(&path, 1, 16).await {
                    Ok(engine) => {
                        let name = engine.name.clone();
                        self.pool.lock().await.push(engine);
                        (Some(path), EngineInfo { native: true, name, workers: pool_size() })
                    }
                    Err(e) => {
                        log::warn!("native engine unavailable: {e}");
                        unavailable()
                    }
                }
            })
            .await
    }

    async fn path(&self, app: &AppHandle) -> Result<PathBuf, String> {
        self.info(app).await.0.clone().ok_or_else(|| "The engine is not available.".to_string())
    }
}

// --- Commands --------------------------------------------------------------------

#[tauri::command]
pub async fn engine_info(app: AppHandle, state: State<'_, Engines>) -> Result<EngineInfo, String> {
    Ok(state.info(&app).await.1.clone())
}

/// Search every position on the given engines, reporting each result as it
/// finishes. Returns the engines that are still usable and whether one died.
async fn run_batch(
    engines: Vec<Uci>,
    fens: Vec<String>,
    opts: SearchOptions,
    cancel: Arc<AtomicBool>,
    on_result: impl Fn(usize, Vec<EngineLine>) + Clone + Send + 'static,
) -> (Vec<Uci>, bool) {
    let fens = Arc::new(fens);
    let runs = Arc::new(Runs::new(fens.len(), engines.len()));
    let failed = Arc::new(AtomicBool::new(false));
    let workers: Vec<_> = engines
        .into_iter()
        .enumerate()
        .map(|(k, mut engine)| {
            let (fens, runs, cancel, failed, on_result) =
                (fens.clone(), runs.clone(), cancel.clone(), failed.clone(), on_result.clone());
            tokio::spawn(async move {
                while !cancel.load(Ordering::Relaxed) && !failed.load(Ordering::Relaxed) {
                    let Some(i) = runs.next(k) else { break };
                    match engine.search(&fens[i], opts).await {
                        Ok(lines) if !cancel.load(Ordering::Relaxed) => on_result(i, lines),
                        Ok(_) => {}
                        Err(e) => {
                            log::error!("engine failed: {e}");
                            failed.store(true, Ordering::Relaxed);
                            return None;
                        }
                    }
                }
                Some(engine)
            })
        })
        .collect();

    let mut alive = Vec::new();
    for w in workers {
        if let Ok(Some(engine)) = w.await {
            alive.push(engine);
        }
    }
    (alive, failed.load(Ordering::Relaxed))
}

/// Analyse many positions in parallel, sending each result as it finishes and
/// `done` at the end (also after a cancel).
#[tauri::command]
pub async fn engine_batch(
    app: AppHandle,
    state: State<'_, Engines>,
    id: u32,
    fens: Vec<String>,
    opts: SearchOptions,
    on_event: Channel<BatchEvent>,
) -> Result<(), String> {
    let path = state.path(&app).await?;
    let _one_at_a_time = state.batch_lock.lock().await;
    let cancel = Arc::new(AtomicBool::new(false));
    *state.batch_cancel.lock().unwrap() = Some((id, cancel.clone()));

    let mut engines = std::mem::take(&mut *state.pool.lock().await);
    let wanted = pool_size().min(fens.len()).max(1);
    while engines.len() < wanted {
        engines.push(Uci::start(&path, 1, 16).await.map_err(|e| format!("Could not start the engine: {e}"))?);
    }

    let channel = on_event.clone();
    let (alive, failed) = run_batch(engines, fens, opts, cancel, move |index, lines| {
        let _ = channel.send(BatchEvent::Result { index, lines });
    })
    .await;
    state.pool.lock().await.extend(alive);
    if failed {
        return Err("The engine stopped unexpectedly. Try again.".into());
    }
    let _ = on_event.send(BatchEvent::Done);
    Ok(())
}

#[tauri::command]
pub fn engine_batch_cancel(state: State<'_, Engines>, id: u32) {
    if let Some((current, cancel)) = &*state.batch_cancel.lock().unwrap() {
        if *current == id {
            cancel.store(true, Ordering::Relaxed);
        }
    }
}

/// Start live analysis of one position. A newer request replaces the running one.
#[tauri::command]
pub async fn engine_live(
    app: AppHandle,
    state: State<'_, Engines>,
    id: u64,
    fen: String,
    opts: SearchOptions,
    on_event: Channel<LiveEvent>,
) -> Result<(), String> {
    let path = state.path(&app).await?;
    let mut live = state.live.lock().unwrap();
    let tx = live.get_or_insert_with(|| {
        let (tx, rx) = mpsc::unbounded_channel();
        tokio::spawn(live_loop(path, rx));
        tx
    });
    tx.send(LiveCmd::Analyze { id, fen, opts, channel: on_event }).map_err(|_| "The engine stopped.".to_string())
}

#[tauri::command]
pub fn engine_live_stop(state: State<'_, Engines>, id: u64) {
    if let Some(tx) = &*state.live.lock().unwrap() {
        let _ = tx.send(LiveCmd::Stop { id });
    }
}

async fn live_loop(path: PathBuf, mut rx: mpsc::UnboundedReceiver<LiveCmd>) {
    let mut engine: Option<Uci> = None;
    let mut next: Option<LiveCmd> = None;
    let mut latest = 0;
    loop {
        let cmd = match next.take() {
            Some(cmd) => cmd,
            None => match rx.recv().await {
                Some(cmd) => cmd,
                None => return,
            },
        };
        if cmd.id() < latest {
            continue;
        }
        latest = cmd.id();
        let LiveCmd::Analyze { id, fen, opts, channel } = cmd else { continue };
        let done = |lines| channel.send(LiveEvent::Done { id, lines });

        if engine.is_none() {
            engine = Uci::start(&path, live_threads(), 64).await.ok();
        }
        let Some(mut e) = engine.take() else {
            let _ = done(None);
            continue;
        };
        if e.go(&fen, opts).await.is_err() {
            let _ = done(None);
            continue;
        }

        let white = white_to_move(&fen);
        let mut lines = BTreeMap::new();
        let mut stopping = false;
        let mut last_sent = Instant::now() - Duration::from_secs(1);
        let alive = loop {
            tokio::select! {
                line = e.recv() => {
                    let Ok(line) = line else { break false };
                    if line.starts_with("bestmove") {
                        let _ = done((!stopping).then(|| lines.values().cloned().collect()));
                        break true;
                    }
                    if stopping {
                        continue;
                    }
                    if let Some((k, l)) = parse_info(&line, white) {
                        lines.insert(k, l);
                        // Early depths arrive in a flood; the UI only needs ~10 updates a second.
                        if last_sent.elapsed() >= Duration::from_millis(100) {
                            last_sent = Instant::now();
                            let _ = channel.send(LiveEvent::Info { id, lines: lines.values().cloned().collect() });
                        }
                    }
                }
                cmd = rx.recv(), if !stopping => {
                    let Some(cmd) = cmd else { return };
                    if cmd.id() <= latest {
                        continue;
                    }
                    latest = cmd.id();
                    next = matches!(cmd, LiveCmd::Analyze { .. }).then_some(cmd);
                    stopping = true;
                    if e.send("stop").await.is_err() {
                        break false;
                    }
                }
            }
        };
        if alive {
            engine = Some(e);
        } else {
            let _ = done(None);
        }
        // Only the newest request matters; skip anything queued behind it.
        while let Ok(cmd) = rx.try_recv() {
            if cmd.id() > latest {
                latest = cmd.id();
                next = matches!(cmd, LiveCmd::Analyze { .. }).then_some(cmd);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The real engine, end to end: every position of a short game comes back
    /// once, with a move. Skipped where the bundled binary isn't present.
    #[cfg(windows)]
    #[tokio::test]
    async fn batch_reviews_every_position() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries/stockfish-x86_64-pc-windows-msvc.exe");
        if !path.exists() {
            return;
        }
        let fens: Vec<String> = [
            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
            "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
            "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
            "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
            "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
            "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
        ]
        .map(String::from)
        .to_vec();
        let mut engines = Vec::new();
        for _ in 0..3 {
            engines.push(Uci::start(&path, 1, 16).await.expect("engine starts"));
        }
        let seen = Arc::new(std::sync::Mutex::new(vec![0; fens.len()]));
        let counts = seen.clone();
        let opts = SearchOptions { depth: 8, multi_pv: 2, movetime: Some(2000) };
        let (alive, failed) = run_batch(engines, fens, opts, Arc::new(AtomicBool::new(false)), move |i, lines| {
            assert!(lines.len() == 2 && lines[0].mv.len() >= 4, "position {i}: {lines:?}");
            counts.lock().unwrap()[i] += 1;
        })
        .await;
        assert!(!failed);
        assert_eq!(alive.len(), 3);
        assert_eq!(*seen.lock().unwrap(), vec![1; 7]);
    }

    #[test]
    fn runs_cover_every_position_once() {
        for (positions, engines) in [(0, 1), (1, 4), (7, 3), (100, 6)] {
            let runs = Runs::new(positions, engines);
            let mut seen = vec![0; positions];
            // Engine 0 is much faster than the rest, so it has to take over their work.
            let mut turn = 0;
            loop {
                turn += 1;
                let engine = if turn % 5 == 0 { turn / 5 % engines } else { 0 };
                match runs.next(engine) {
                    Some(i) => seen[i] += 1,
                    None => break,
                }
            }
            assert!(seen.iter().all(|&n| n == 1), "{positions} positions, {engines} engines: {seen:?}");
        }
    }

    #[test]
    fn parses_scores_from_whites_view() {
        let (k, l) = parse_info(
            "info depth 18 seldepth 24 multipv 2 score cp 35 nodes 1 nps 1 pv e7e5 g1f3",
            false,
        )
        .unwrap();
        assert_eq!((k, l.depth, l.score.cp, l.mv.as_str(), l.pv.len()), (2, 18, -35, "e7e5", 2));

        let (_, l) = parse_info("info depth 9 score mate -3 pv h7h8", true).unwrap();
        assert_eq!((l.score.cp, l.score.mate), (-100_000, Some(-3)));

        assert!(parse_info("info depth 9 score cp 20 lowerbound pv e2e4", true).is_none());
        assert!(parse_info("info depth 9 currmove e2e4 currmovenumber 1", true).is_none());
    }
}
