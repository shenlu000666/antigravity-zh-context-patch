'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const injectorPath = path.join(rootDir, 'src', 'inject-ctx-badge.cjs');
const installerPath = path.join(rootDir, 'install.cjs');

// 1. AST syntax check on repository scripts
execFileSync(process.execPath, ['--check', injectorPath], { stdio: 'inherit' });
execFileSync(process.execPath, ['--check', installerPath], { stdio: 'inherit' });

// 2. Test idempotent injection against a mock extracted app directory
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ctx-smoke-'));
try {
  const distDir = path.join(tmpRoot, 'dist');
  fs.mkdirSync(distDir, { recursive: true });

  fs.writeFileSync(
    path.join(distDir, 'ipcHandlers.js'),
    '"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\nexports.registerIpcHandlers = function registerIpcHandlers() {};\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(distDir, 'preload.js'),
    '"use strict";\nconst electron_1 = { ipcRenderer: { invoke: async () => ({ found: false }) } };\n',
    'utf8'
  );

  // First injection
  execFileSync(process.execPath, [injectorPath, tmpRoot], { stdio: 'inherit' });
  const ipcOnce = fs.readFileSync(path.join(distDir, 'ipcHandlers.js'), 'utf8');
  const preloadOnce = fs.readFileSync(path.join(distDir, 'preload.js'), 'utf8');

  assert(ipcOnce.includes('AGY_CTX_BADGE_IPC_START'), 'Missing IPC start marker');
  assert(preloadOnce.includes('AGY_CTX_BADGE_PRELOAD_START'), 'Missing preload start marker');

  // Second injection (must be idempotent, replacing in-place without duplication)
  execFileSync(process.execPath, [injectorPath, tmpRoot], { stdio: 'inherit' });
  const ipcTwice = fs.readFileSync(path.join(distDir, 'ipcHandlers.js'), 'utf8');
  const preloadTwice = fs.readFileSync(path.join(distDir, 'preload.js'), 'utf8');

  assert.strictEqual(ipcOnce, ipcTwice, 'IPC injection should be strictly idempotent');
  assert.strictEqual(preloadOnce, preloadTwice, 'Preload injection should be strictly idempotent');

  // Syntax check injected outputs
  execFileSync(process.execPath, ['--check', path.join(distDir, 'ipcHandlers.js')], { stdio: 'inherit' });
  execFileSync(process.execPath, ['--check', path.join(distDir, 'preload.js')], { stdio: 'inherit' });

  console.log('[PASS] All smoke tests passed!');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
