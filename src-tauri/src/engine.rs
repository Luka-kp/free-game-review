// Native Stockfish, run as a separate process and driven over UCI: a pool of
// single-threaded engines that review a whole game in parallel, plus one
// multi-threaded engine for live analysis while exploring or retrying.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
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
/// memory). Phones get fewer to save battery and heat.
fn pool_size() -> usize {
    if cfg!(target_os = "android") {
        (cores() / 2).clamp(1, 4)
    } else {
        cores().saturating_sub(2).clamp(1, 12)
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

    let fens = Arc::new(fens);
    let next = Arc::new(AtomicUsize::new(0));
    let failed = Arc::new(AtomicBool::new(false));
    let workers: Vec<_> = engines
        .into_iter()
        .map(|mut engine| {
            let (fens, next, cancel, failed, channel) =
                (fens.clone(), next.clone(), cancel.clone(), failed.clone(), on_event.clone());
            tokio::spawn(async move {
                while !cancel.load(Ordering::Relaxed) && !failed.load(Ordering::Relaxed) {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= fens.len() {
                        break;
                    }
                    match engine.search(&fens[i], opts).await {
                        Ok(lines) if !cancel.load(Ordering::Relaxed) => {
                            let _ = channel.send(BatchEvent::Result { index: i, lines });
                        }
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
    state.pool.lock().await.extend(alive);
    if failed.load(Ordering::Relaxed) {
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
