// Downloads the official Stockfish 19 builds the app bundles: the Windows
// sidecar (src-tauri/binaries) and the Android one, which ships inside the APK
// as a native library. Each download is checked against its published SHA-256.
// Runs from setup.mjs; does nothing when the files are already there.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const RELEASE = 'https://github.com/official-stockfish/Stockfish/releases/download/sf_19';

const ENGINES = [
  {
    archive: 'stockfish-windows-x86-64-universal.zip',
    sha256: '3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7',
    member: 'stockfish/stockfish-windows-x86-64-universal.exe',
    dest: 'src-tauri/binaries/stockfish-x86_64-pc-windows-msvc.exe',
  },
  {
    archive: 'stockfish-android-arm64-universal.tar.gz',
    sha256: 'ebb24051aa4a222b4daaf049b882ecf1163d370c128fe02316602643f4d5e426',
    member: 'stockfish/stockfish-android-arm64-universal',
    dest: 'src-tauri/binaries/android/arm64-v8a/libstockfish.so',
  },
];

// bsdtar (built into Windows 10+) reads both .zip and .tar.gz; Git Bash's GNU tar doesn't.
const TAR = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

export async function fetchEngines(root) {
  for (const e of ENGINES) {
    const dest = join(root, e.dest);
    if (existsSync(dest)) continue;
    const work = join(tmpdir(), `fgr-engine-${process.pid}`);
    mkdirSync(work, { recursive: true });
    try {
      const archive = join(work, e.archive);
      console.log(`engines: downloading ${e.archive}…`);
      const res = await fetch(`${RELEASE}/${e.archive}`);
      if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(archive));
      if ((await sha256(archive)) !== e.sha256) throw new Error(`${e.archive}: checksum mismatch`);
      execFileSync(TAR, ['-xf', archive, '-C', work, e.member, 'stockfish/Copying.txt']);
      mkdirSync(dirname(dest), { recursive: true });
      renameSync(join(work, e.member), dest);
      const license = join(root, 'src-tauri/binaries/STOCKFISH-COPYING.txt');
      if (!existsSync(license)) renameSync(join(work, 'stockfish/Copying.txt'), license);
      console.log(`engines: ${e.dest}`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
}
