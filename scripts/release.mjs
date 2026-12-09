// Publishes a new version to everyone who has the app:
//
//   npm run release -- 1.0.1 "What changed, shown in the update notice"
//
// Builds the Windows installer and the Android APK and publishes them as a
// release of the public repo Luka-kp/free-game-review-releases, together with
// latest.json, which installed apps check for updates. The two installers are
// also attached to a release of the source repo. Installed copies see the update within a few hours, or the
// next time they start. The files also land in releases/<version>/.
//
// One-time setup: GitHub CLI logged in (`gh auth login`).
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'Luka-kp/free-game-review-releases';
const SOURCE_REPO = 'Luka-kp/free-game-review';
// Same names in every release, so .../releases/latest/download/<name> always
// gives the newest version.
const SETUP = 'FreeGameReview-setup.exe';
const APK = 'FreeGameReview.apk';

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
  // Full path: Windows may be set not to run programs from the current folder by name.
  const gradlew = `"${join(android, 'gradlew.bat')}"`;
  const res = spawnSync(gradlew, [...gradle, '-PtargetList=aarch64', '-ParchList=arm64', '-PabiList=arm64-v8a'], {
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

const latestUrl = (name) => `https://github.com/${REPO}/releases/latest/download/${name}`;

// --- Checks before spending ten minutes on builds ------------------------------

console.log(`Releasing Free Game Review ${version}\n`);
const updaterKey = join(secrets, 'updater.key');
if (!existsSync(updaterKey)) fail(`Missing ${updaterKey} (the update signing key).`);
if (!existsSync(join(secrets, 'android-signing.properties'))) fail('Missing the Android signing key in ~/.free-game-review.');
try {
  gh(['auth', 'status']);
} catch {
  fail('GitHub CLI is not logged in. Run: gh auth login');
}

let repoExists = true;
try {
  gh(['repo', 'view', REPO, '--json', 'name']);
} catch {
  repoExists = false;
}
if (repoExists) {
  const live = await fetch(latestUrl('latest.json'));
  if (live.ok) {
    const published = (await live.json()).version;
    if (!newer(version, published)) fail(`${version} is not newer than the published ${published}.`);
  }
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
copyFileSync(join(nsisDir, setupName), join(out, SETUP));
copyFileSync(apkPath, join(out, APK));

const tag = `v${version}`;
const fileUrl = (name) => `https://github.com/${REPO}/releases/download/${tag}/${name}`;
writeFileSync(
  join(out, 'latest.json'),
  JSON.stringify(
    {
      version,
      notes: notes || null,
      pub_date: new Date().toISOString(),
      platforms: {
        'windows-x86_64': { signature, url: fileUrl(SETUP) },
        // Tauri's updater rejects the whole file if any entry lacks `signature`;
        // Android checks the APK by its sha256 (and Android's own signing) instead.
        android: { url: fileUrl(APK), sha256: apkSha, signature: '' },
      },
    },
    null,
    2,
  ) + '\n',
);

// --- Publish ---------------------------------------------------------------------

if (!repoExists) {
  console.log(`\nCreating public repo ${REPO}…`);
  gh(['repo', 'create', REPO, '--public', '--description', 'Free Game Review for Windows and Android: downloads']);
}
// The repo's front page, kept in sync with scripts/releases-readme.md.
const readme = readFileSync(join(root, 'scripts', 'releases-readme.md'));
let readmeSha;
try {
  const current = JSON.parse(gh(['api', `repos/${REPO}/contents/README.md`]));
  readmeSha = current.sha;
  if (Buffer.from(current.content, 'base64').equals(readme)) readmeSha = 'same';
} catch {
  // No README yet (new repo).
}
if (readmeSha !== 'same') {
  const body = { message: 'Update README', content: readme.toString('base64'), ...(readmeSha && { sha: readmeSha }) };
  gh(['api', '-X', 'PUT', `repos/${REPO}/contents/README.md`, '--input', '-'], JSON.stringify(body));
}

console.log(`\n— Publishing ${tag} to ${REPO}…`);
gh([
  'release', 'create', tag,
  join(out, SETUP), join(out, APK), join(out, 'latest.json'),
  '--repo', REPO,
  '--title', `Free Game Review ${version}`,
  '--notes', notes || `Version ${version}`,
  '--latest',
]);

// The same installers on the source repo, so the code and downloads sit together.
// Updates keep coming from REPO; a failure here doesn't stop the release.
console.log(`
— Attaching installers to ${tag} in ${SOURCE_REPO}…`);
try {
  gh([
    'release', 'create', tag,
    join(out, SETUP), join(out, APK),
    '--repo', SOURCE_REPO,
    '--title', `Free Game Review ${version}`,
    '--notes', notes || `Version ${version}`,
    '--latest',
  ]);
} catch (e) {
  console.warn(`  Couldn't publish to ${SOURCE_REPO}: ${e.stderr || e.message}`);
}

// Check what installed apps and new users will actually get. The release is
// already out by now, so retry a dropped connection rather than failing on it.
async function fetchRetry(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (attempt === 4) throw e;
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}
const live = await fetchRetry(`${latestUrl('latest.json')}?t=${Date.now()}`);
if (!live.ok || (await live.json()).version !== version) fail('latest.json for the new release is not reachable.');
for (const name of [SETUP, APK]) {
  const res = await fetchRetry(latestUrl(name), { method: 'HEAD' });
  if (!res.ok) fail(`${name} is not downloadable (HTTP ${res.status}).`);
}

console.log(`\n✓ Released ${version}. Installed apps will offer it shortly.`);
console.log(`  Share: https://github.com/${REPO}/releases/latest`);
console.log(`  Files: ${out}`);
console.log('  Commit the version bump in package.json and Cargo.toml when you’re ready.');
