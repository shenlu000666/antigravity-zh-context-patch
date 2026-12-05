#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync, spawn } = require('child_process');

const UPSTREAM_REPO = 'https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization.git';
const ROOT_DIR = __dirname;
const CACHE_DIR = path.join(ROOT_DIR, '.cache');
const UPSTREAM_DIR = path.join(CACHE_DIR, 'zh-upstream');
const WORK_EXTRACT_DIR = path.join(CACHE_DIR, 'extracted-work');
const INJECTOR_PATH = path.join(ROOT_DIR, 'src', 'inject-ctx-badge.cjs');

function parseArgs(argv) {
  const opts = {
    contextOnly: false,
    zhOnly: false,
    restore: false,
    restart: false,
    appDir: '',
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--context-only') opts.contextOnly = true;
    else if (arg === '--zh-only') opts.zhOnly = true;
    else if (arg === '--restore') opts.restore = true;
    else if (arg === '--restart') opts.restart = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--app-dir' && argv[i + 1]) {
      opts.appDir = argv[++i];
    }
  }
  if (opts.contextOnly && opts.zhOnly) {
    throw new Error('Cannot combine --context-only and --zh-only.');
  }
  return opts;
}

function printHelp() {
  console.log(`
Usage: node install.cjs [options]

Options:
  (default)        Apply latest Chinese Localization + Real Context/Turn Badge
  --context-only   Inject ONLY the Context/Turn Badge (keep original English UI)
  --zh-only        Apply ONLY Chinese Localization (without Context Badge)
  --restore        Restore clean vanilla app.asar from backup
  --restart        Close running Antigravity before writing and relaunch afterwards
  --app-dir <dir>  Custom Antigravity installation root directory
  -h, --help       Show this help message
`);
}

function detectInstallPaths(customAppDir) {
  const candidates = [];
  if (customAppDir) {
    candidates.push(customAppDir);
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'Programs', 'antigravity'));
    if (process.env.ProgramFiles) {
      candidates.push(path.join(process.env.ProgramFiles, 'Antigravity'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Antigravity.app');
    candidates.push(path.join(os.homedir(), 'Applications', 'Antigravity.app'));
  } else {
    candidates.push('/opt/Antigravity');
    candidates.push('/opt/antigravity');
    candidates.push('/usr/lib/antigravity');
    candidates.push(path.join(os.homedir(), '.local', 'share', 'antigravity'));
  }

  for (const appDir of candidates) {
    const resourcesDir = process.platform === 'darwin' && appDir.endsWith('.app')
      ? path.join(appDir, 'Contents', 'Resources')
      : path.join(appDir, 'resources');
    const asarPath = path.join(resourcesDir, 'app.asar');
    if (fs.existsSync(asarPath)) {
      return { appDir, resourcesDir, asarPath };
    }
  }

  throw new Error(
    'Could not auto-detect Antigravity installation. Pass --app-dir "<path-to-Antigravity>" explicitly.'
  );
}

function getAsarCommand() {
  const major = parseInt(process.versions.node.split('.')[0], 10);
  return major >= 18 ? 'npx -y @electron/asar' : 'npx -y asar@3.2.0';
}

function isPatchedAsar(asarPath) {
  try {
    const buf = fs.readFileSync(asarPath);
    return (
      buf.includes('AGY_CTX_BADGE_PRELOAD_START') ||
      buf.includes('contextMenuTranslationMap') ||
      buf.includes('已向 preload.js 注入') ||
      buf.includes('__agyDomTranslatorInitialized')
    );
  } catch {
    return false;
  }
}

function stopAntigravity() {
  console.log('[*] Stopping running Antigravity processes...');
  if (process.platform === 'win32') {
    try { execSync('taskkill /F /IM Antigravity.exe', { stdio: 'ignore' }); } catch {}
    try { execSync('taskkill /F /IM language_server.exe', { stdio: 'ignore' }); } catch {}
  } else if (process.platform === 'darwin') {
    try { execSync('pkill -xi "antigravity|language_server"', { stdio: 'ignore' }); } catch {}
  } else {
    try { execSync('pkill -x "antigravity|language_server"', { stdio: 'ignore' }); } catch {}
  }
}

function launchAntigravity(appDir) {
  console.log('[*] Launching Antigravity...');
  if (process.platform === 'darwin') {
    const match = appDir.match(/^.*\.app/);
    const bundle = match ? match[0] : appDir;
    spawn('open', ['-a', bundle], { detached: true, stdio: 'ignore' }).unref();
  } else {
    const exeName = process.platform === 'win32' ? 'Antigravity.exe' : 'antigravity';
    const exePath = path.join(appDir, exeName);
    if (fs.existsSync(exePath)) {
      spawn(exePath, [], { detached: true, stdio: 'ignore' }).unref();
    }
  }
}

function runGitWithFallback(argsStr, opts) {
  try {
    execSync(`git ${argsStr}`, opts);
  } catch (err) {
    if (process.platform === 'win32') {
      execSync(`git -c http.sslBackend=openssl ${argsStr}`, opts);
    } else {
      throw err;
    }
  }
}

function syncUpstreamRepo() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (!fs.existsSync(path.join(UPSTREAM_DIR, '.git'))) {
    console.log('[*] Cloning latest upstream Chinese localization dictionary...');
    runGitWithFallback(`clone --depth 1 "${UPSTREAM_REPO}" "${UPSTREAM_DIR}"`, { stdio: 'inherit' });
  } else {
    console.log('[*] Syncing latest upstream Chinese localization dictionary...');
    try {
      runGitWithFallback('pull --ff-only', { cwd: UPSTREAM_DIR, stdio: 'inherit' });
    } catch {
      console.warn('[!] git pull skipped (offline or diverged); using cached dictionary.');
    }
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const { appDir, resourcesDir, asarPath } = detectInstallPaths(opts.appDir);
  const vanillaBakPath = path.join(resourcesDir, 'app.asar.vanilla.bak');
  const legacyBakPath = path.join(resourcesDir, 'app.asar.bak');

  console.log(`[i] Target Antigravity: ${appDir}`);

  if (opts.restart) {
    stopAntigravity();
  }

  if (opts.restore) {
    const restoreSource = fs.existsSync(vanillaBakPath) && !isPatchedAsar(vanillaBakPath)
      ? vanillaBakPath
      : (fs.existsSync(legacyBakPath) && !isPatchedAsar(legacyBakPath) ? legacyBakPath : '');
    if (!restoreSource) {
      throw new Error('No clean vanilla backup (app.asar.vanilla.bak) found to restore from.');
    }
    fs.copyFileSync(restoreSource, asarPath);
    console.log(`[OK] Restored clean vanilla app.asar from ${path.basename(restoreSource)}`);
    if (opts.restart) launchAntigravity(appDir);
    return;
  }

  // Save a clean vanilla backup whenever app.asar is currently unpatched (e.g. fresh install or right after official update)
  if (!isPatchedAsar(asarPath)) {
    try {
      fs.copyFileSync(asarPath, vanillaBakPath);
      console.log(`[OK] Updated clean vanilla backup: ${vanillaBakPath}`);
    } catch (err) {
      console.warn(`[!] Could not write backup file (${err.message}), continuing...`);
    }
  }

  const asarCmd = getAsarCommand();
  let extractDir = WORK_EXTRACT_DIR;

  if (!opts.contextOnly) {
    syncUpstreamRepo();
    extractDir = path.join(UPSTREAM_DIR, 'extracted');
  } else {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }

  if (fs.existsSync(extractDir)) {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }

  // Extract from clean vanilla backup if available and matching version, otherwise from live app.asar
  console.log('[*] Extracting app.asar...');
  execSync(`${asarCmd} extract "${asarPath}" "${extractDir}"`, { stdio: 'inherit' });

  const pkgPath = path.join(extractDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      console.log(`[i] Detected Antigravity version: v${pkg.version}`);
    } catch {}
  }

  if (!opts.contextOnly) {
    console.log('[*] Applying Chinese localization...');
    execSync('node localize.js --apply-only', { cwd: UPSTREAM_DIR, stdio: 'inherit' });
  }

  if (!opts.zhOnly) {
    console.log('[*] Injecting Official Context & Turn Badge...');
    execSync(`node "${INJECTOR_PATH}" "${extractDir}"`, { stdio: 'inherit' });
  }

  // AST syntax gate before repacking
  console.log('[*] Running AST syntax verification...');
  execSync(`node --check "${path.join(extractDir, 'dist', 'ipcHandlers.js')}"`, { stdio: 'inherit' });
  execSync(`node --check "${path.join(extractDir, 'dist', 'preload.js')}"`, { stdio: 'inherit' });

  const tempAsar = path.join(CACHE_DIR, 'app.asar.patched');
  if (fs.existsSync(tempAsar)) {
    fs.unlinkSync(tempAsar);
  }

  console.log('[*] Repacking app.asar...');
  execSync(`${asarCmd} pack "${extractDir}" "${tempAsar}" --unpack-dir "**/chrome-devtools-mcp/**"`, {
    stdio: 'inherit'
  });

  fs.copyFileSync(tempAsar, asarPath);
  fs.unlinkSync(tempAsar);
  fs.rmSync(extractDir, { recursive: true, force: true });

  console.log('\n[SUCCESS] Patch deployed successfully!');
  if (opts.restart) {
    launchAntigravity(appDir);
  } else {
    console.log('[TIP] Fully quit and reopen Antigravity (Tray Icon -> Quit) to activate all changes.');
  }
}

try {
  main();
} catch (err) {
  console.error(`\n[ERROR] ${err.message}`);
  process.exit(1);
}
