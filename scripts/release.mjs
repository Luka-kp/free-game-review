// Publishes a new version to everyone who has the app:
//
//   npm run release -- 1.0.1 "What changed, shown in the update notice"
//
// Builds the Windows installer and the Android APK, uploads them to the
// private updates repo, then points latest.json at them. Installed copies see
// the update within a few hours, or the next time they start. The files also
// land in releases/<version>/ for sending to someone new.
//
// One-time setup (see README): GitHub CLI logged in (`gh auth login`), and the
// app's read-only key saved in ~/.free-game-review/update-token.txt.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'Luka-kp/free-game-review-updates';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const secrets = join(homedir(), '.free-game-review');

const [version, notes = ''] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('Usage: npm run release -- <version like 1.0.1> "what changed"');
  process.exit(1);
}

function fail(msg) {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

/** Run a command, streaming its output. Windows needs a shell for npx. */
function run(cmd, args, env = {}) {
  const quoted = args.map((a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a));
  const res = spawnSync(cmd, quoted, { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, ...env } });
  if (res.status !== 0) fail(`${cmd} ${args.join(' ')} failed`);
}

/** `tauri android build` links the Rust library into the Android project with a
 *  symlink, which Windows only allows in Developer Mode. Without it, the Rust
 *  build still succeeds before that step, so copy the library and run Gradle. */
function buildAndroid() {
  const started = Date.now();
  const args = ['tauri', 'android', 'build', '--apk', '--target', 'aarch64'];
  const tauri = spawnSync('npx', args, { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, ...androidEnv } });
  if (tauri.status === 0) return;

  const lib = join(root, 'src-tauri', 'target', 'aarch64-linux-android', 'release', 'libapp_lib.so');
  if (!existsSync(lib) || statSync(lib).mtimeMs < started) fail('The Android build failed.');
  console.log('\n(Symlinks need Windows Developer Mode; copying the library and packaging with Gradle instead.)');
  const android = join(root, 'src-tauri', 'gen', 'android');
  const jniLibs = join(android, 'app', 'src', 'main', 'jniLibs', 'arm64-v8a');
  mkdirSync(jniLibs, { recursive: true });
  rmSync(join(jniLibs, 'libapp_lib.so'), { force: true });
  copyFileSync(lib, join(jniLibs, 'libapp_lib.so'));
  const gradle = ['assembleUniversalRelease', '-x', 'rustBuildUniversalRelease', '-x', 'rustBuildArm64Release'];
  const res = spawnSync('gradlew.bat', [...gradle, '-PtargetList=aarch64', '-ParchList=arm64', '-PabiList=arm64-v8a'], {
    cwd: android,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...androidEnv },
  });
  if (res.status !== 0) fail('Packaging the Android app failed.');
}

function gh(args, input) {
  return execFileSync('gh', args, { cwd: root, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

// --- Checks before spending ten minutes on builds ------------------------------

console.log(`Releasing Free Game Review ${version}\n`);
const updaterKey = join(secrets, 'updater.key');
const tokenFile = join(secrets, 'update-token.txt');
if (!existsSync(updaterKey)) fail(`Missing ${updaterKey} (the update signing key).`);
if (!existsSync(join(secrets, 'android-signing.properties'))) fail('Missing the Android signing key in ~/.free-game-review.');
if (!existsSync(tokenFile)) fail(`Missing ${tokenFile}: the app's read-only key for ${REPO}. See README.`);
try {
  gh(['auth', 'status']);
} catch {
  fail('GitHub CLI is not logged in. Run: gh auth login');
}

try {
  gh(['repo', 'view', REPO, '--json', 'name']);
} catch {
  console.log(`Creating private repo ${REPO}…`);
  gh(['repo', 'create', REPO, '--private', '--description', 'Free Game Review updates']);
}

// The key baked into the app must be able to read the updates repo.
const token = readFileSync(tokenFile, 'utf8').trim();
const probe = await fetch(`https://api.github.com/repos/${REPO}`, { headers: { Authorization: `token ${token}` } });
if (!probe.ok) fail(`The key in ${tokenFile} can't read ${REPO} (HTTP ${probe.status}). Check its repository access.`);

let manifestSha;
try {
  const current = JSON.parse(gh(['api', `repos/${REPO}/contents/latest.json`]));
  manifestSha = current.sha;
  const live = JSON.parse(Buffer.from(current.content, 'base64').toString('utf8')).version;
  if (!newer(version, live)) fail(`${version} is not newer than the published ${live}.`);
} catch (e) {
  if (e.status === 1 && !String(e.stderr).includes('404')) throw e;
}

// --- Version bump ---------------------------------------------------------------

const pkgPath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
pkg.version = version;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
const cargoPath = join(root, 'src-tauri', 'Cargo.toml');
writeFileSync(cargoPath, readFileSync(cargoPath, 'utf8').replace(/^version = ".*"$/m, `version = "${version}"`));

// --- Builds ----------------------------------------------------------------------

const sdk = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk');
const ndkDir = join(sdk, 'ndk');
const ndk = existsSync(ndkDir)
  ? join(ndkDir, readdirSync(ndkDir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1))
  : undefined;
const studioJdk = 'C:\\Program Files\\Android\\Android Studio\\jbr';
const androidEnv = {
  ANDROID_HOME: sdk,
  NDK_HOME: process.env.NDK_HOME ?? ndk,
  JAVA_HOME: existsSync(studioJdk) ? studioJdk : process.env.JAVA_HOME,
};

console.log('\n— Building the Windows installer…');
run('npx', ['tauri', 'build'], {
  TAURI_SIGNING_PRIVATE_KEY: readFileSync(updaterKey, 'utf8').trim(),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
});
const nsisDir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
const setupName = readdirSync(nsisDir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
if (!setupName) fail(`No installer for ${version} in ${nsisDir}`);
const signature = readFileSync(join(nsisDir, `${setupName}.sig`), 'utf8').trim();

console.log('\n— Building the Android app…');
buildAndroid();
const apkPath = join(root, 'src-tauri', 'gen', 'android', 'app', 'build', 'outputs', 'apk', 'universal', 'release', 'app-universal-release.apk');
if (!existsSync(apkPath)) fail(`No APK at ${apkPath}`);
const apkSha = createHash('sha256').update(readFileSync(apkPath)).digest('hex');

const out = join(root, 'releases', version);
mkdirSync(out, { recursive: true });
const exe = join(out, `FreeGameReview-${version}-setup.exe`);
const apk = join(out, `FreeGameReview-${version}.apk`);
copyFileSync(join(nsisDir, setupName), exe);
copyFileSync(apkPath, apk);

// --- Publish ---------------------------------------------------------------------

console.log(`\n— Uploading to ${REPO}…`);
const tag = `v${version}`;
gh(['release', 'create', tag, exe, apk, '--repo', REPO, '--title', version, '--notes', notes || `Version ${version}`]);
const assets = JSON.parse(gh(['api', `repos/${REPO}/releases/tags/${tag}`])).assets;
const assetUrl = (name) => assets.find((a) => a.name === name)?.url ?? fail(`Uploaded asset ${name} not found`);

const manifest = {
  version,
  notes: notes || null,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': { signature, url: assetUrl(`FreeGameReview-${version}-setup.exe`) },
    android: { url: assetUrl(`FreeGameReview-${version}.apk`), sha256: apkSha },
  },
};
const body = {
  message: `Release ${version}`,
  content: Buffer.from(JSON.stringify(manifest, null, 2) + '\n').toString('base64'),
  ...(manifestSha && { sha: manifestSha }),
};
gh(['api', '-X', 'PUT', `repos/${REPO}/contents/latest.json`, '--input', '-'], JSON.stringify(body));

// Check the exact path installed apps take, with their key: manifest, then the installer.
const appHeaders = { Authorization: `token ${token}` };
const live = await fetch(`https://raw.githubusercontent.com/${REPO}/main/latest.json?t=${Date.now()}`, { headers: appHeaders });
if (!live.ok) fail(`Installed apps can't read latest.json (HTTP ${live.status}).`);
const download = await fetch(manifest.platforms['windows-x86_64'].url, {
  headers: { ...appHeaders, Accept: 'application/octet-stream' },
});
await download.body?.cancel();
if (!download.ok) fail(`Installed apps can't download the installer (HTTP ${download.status}).`);

console.log(`\n✓ Released ${version}. Installed apps will offer it shortly.`);
console.log(`  Files to send to someone new: ${out}`);
console.log('  Commit the version bump in package.json and Cargo.toml when you’re ready.');
