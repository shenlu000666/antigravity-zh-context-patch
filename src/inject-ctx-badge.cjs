#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const extractDir = process.argv[2] || path.join(process.cwd(), 'extracted');
const warnTokens = parseInt(process.env.AGY_CTX_WARN_TOKENS || '250000', 10) || 250000;
const highTokens = parseInt(process.env.AGY_CTX_HIGH_TOKENS || '400000', 10) || 400000;

const ipcPath = path.join(extractDir, 'dist', 'ipcHandlers.js');
const preloadPath = path.join(extractDir, 'dist', 'preload.js');

if (!fs.existsSync(ipcPath)) {
  throw new Error(`Cannot find dist/ipcHandlers.js at: ${ipcPath}`);
}
if (!fs.existsSync(preloadPath)) {
  throw new Error(`Cannot find dist/preload.js at: ${preloadPath}`);
}

function upsertMarkedBlock(filePath, startMarker, endMarker, blockContent) {
  const existing = fs.readFileSync(filePath, 'utf8');
  const wrapped = `${startMarker}\n${blockContent.trim()}\n${endMarker}`;
  const startIdx = existing.indexOf(startMarker);
  const endIdx = existing.indexOf(endMarker);

  let updated;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    updated = existing.slice(0, startIdx) + wrapped + existing.slice(endIdx + endMarker.length);
  } else {
    updated = existing.trimEnd() + '\n\n' + wrapped + '\n';
  }
  fs.writeFileSync(filePath, updated, 'utf8');
}

// 1. Inject main-process IPC handler into dist/ipcHandlers.js
const IPC_START = '/* === AGY_CTX_BADGE_IPC_START === */';
const IPC_END = '/* === AGY_CTX_BADGE_IPC_END === */';

const ipcSnippet = `
(function attachAgyContextStatsHandler() {
    const electronMod = (typeof electron_1 !== "undefined" && electron_1.ipcMain)
        ? electron_1
        : require("electron");
    const fsSync = require("fs");
    const pathMod = require("path");
    const osMod = require("os");
    const transcriptCache = new Map();

    function parseTranscriptFile(filePath, stat) {
        const cached = transcriptCache.get(filePath);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
            return cached.data;
        }
        const content = fsSync.readFileSync(filePath, "utf8");
        const lines = content.split("\\n");
        let userTurns = 0;
        let compactions = 0;
        let lastTokens = { input: 0, cache: 0, output: 0, total: 0 };
        const userTexts = [];
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i].trim();
            if (!l) continue;
            try {
                const obj = JSON.parse(l);
                if (obj.type === "USER_INPUT" && obj.source === "USER_EXPLICIT") {
                    userTurns++;
                    const raw = obj.content || "";
                    const m = raw.match(/<USER_REQUEST>([\\s\\S]*?)<\\/USER_REQUEST>/);
                    const txt = (m ? m[1] : raw).replace(/\\s+/g, " ").trim();
                    if (txt) userTexts.push(txt);
                } else if (obj.type === "CHECKPOINT") {
                    compactions++;
                } else if (obj.type === "PLANNER_RESPONSE" && (obj.input_tokens || obj.cache_read_tokens)) {
                    const inp = obj.input_tokens || 0;
                    const cache = obj.cache_read_tokens || 0;
                    const out = obj.output_tokens || 0;
                    lastTokens = { input: inp, cache: cache, output: out, total: inp + cache + out };
                }
            } catch {}
        }
        const data = { userTurns, compactions, lastTokens, userTexts };
        transcriptCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, data });
        return data;
    }

    function registerStatsHandler() {
        try {
            electronMod.ipcMain.removeHandler("agy:get-context-stats");
        } catch {}
        electronMod.ipcMain.handle("agy:get-context-stats", async (_event, payload) => {
            try {
                const brainDir = pathMod.join(osMod.homedir(), ".gemini", "antigravity", "brain");
                if (!fsSync.existsSync(brainDir)) return { found: false };

                const cid = payload && typeof payload.cascadeId === "string" ? payload.cascadeId.trim() : "";
                if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cid)) {
                    const directFile = pathMod.join(brainDir, cid, ".system_generated", "logs", "transcript.jsonl");
                    if (fsSync.existsSync(directFile)) {
                        const stat = fsSync.statSync(directFile);
                        const d = parseTranscriptFile(directFile, stat);
                        return { found: true, id: cid, userTurns: d.userTurns, compactions: d.compactions, lastTokens: d.lastTokens };
                    }
                }

                const snippets = (payload && Array.isArray(payload.userSnippets))
                    ? payload.userSnippets.map(s => String(s || "").replace(/\\s+/g, " ").trim()).filter(Boolean)
                    : [];
                if (snippets.length === 0) return { found: false };

                const entries = fsSync.readdirSync(brainDir, { withFileTypes: true });
                const candidates = [];
                for (let i = 0; i < entries.length; i++) {
                    const ent = entries[i];
                    if (!ent.isDirectory()) continue;
                    const tf = pathMod.join(brainDir, ent.name, ".system_generated", "logs", "transcript.jsonl");
                    try {
                        const st = fsSync.statSync(tf);
                        candidates.push({ id: ent.name, file: tf, stat: st });
                    } catch {}
                }
                candidates.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

                const limit = Math.min(candidates.length, 40);
                let best = null;
                let bestScore = 0;
                const lastSnippet = snippets[snippets.length - 1].slice(0, 80);

                for (let i = 0; i < limit; i++) {
                    const c = candidates[i];
                    const d = parseTranscriptFile(c.file, c.stat);
                    if (d.userTexts.length === 0) continue;

                    let matchCount = 0;
                    for (let j = 0; j < snippets.length; j++) {
                        const probe = snippets[j].slice(0, 80);
                        if (!probe) continue;
                        const matched = d.userTexts.some(ut => ut.includes(probe) || probe.includes(ut));
                        if (matched) matchCount++;
                    }
                    if (matchCount === 0) continue;

                    const tailTexts = d.userTexts.slice(-3);
                    const tailMatched = tailTexts.some(ut => ut.includes(lastSnippet) || lastSnippet.includes(ut));
                    const score = matchCount * 10 + (tailMatched ? 25 : 0);

                    if (score > bestScore) {
                        bestScore = score;
                        best = { found: true, id: c.id, userTurns: d.userTurns, compactions: d.compactions, lastTokens: d.lastTokens };
                    }
                }
                return best || { found: false };
            } catch {
                return { found: false };
            }
        });
    }

    const origRegister = exports.registerIpcHandlers;
    if (typeof origRegister === "function") {
        exports.registerIpcHandlers = function(...args) {
            const ret = origRegister.apply(this, args);
            registerStatsHandler();
            return ret;
        };
    } else {
        registerStatsHandler();
    }
})();
`;

upsertMarkedBlock(ipcPath, IPC_START, IPC_END, ipcSnippet);
console.log('[OK] Injected agy:get-context-stats into dist/ipcHandlers.js');

// 2. Inject renderer Context & Turn Badge into dist/preload.js
const PRELOAD_START = '/* === AGY_CTX_BADGE_PRELOAD_START === */';
const PRELOAD_END = '/* === AGY_CTX_BADGE_PRELOAD_END === */';

const warnK = Math.round(warnTokens / 1000);
const highK = Math.round(highTokens / 1000);

const preloadSnippet = `
(function initContextLengthBadge() {
  const ipc = (typeof electron_1 !== 'undefined' && electron_1.ipcRenderer)
    ? electron_1.ipcRenderer
    : require('electron').ipcRenderer;
  const WARN_TOKENS = ${warnTokens};
  const HIGH_TOKENS = ${highTokens};

  let badgeEl = null;
  let lastText = '';
  let lastTitle = '';
  let lastLevel = '';
  let isUpdating = false;
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  function estimateTokens(str) {
    if (!str) return 0;
    let cjk = 0;
    let other = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (
        (code >= 0x4e00 && code <= 0x9fff) ||
        (code >= 0x3400 && code <= 0x4dbf) ||
        (code >= 0x3000 && code <= 0x303f) ||
        (code >= 0xff00 && code <= 0xffef)
      ) {
        cjk++;
      } else {
        other++;
      }
    }
    return Math.ceil(cjk * 0.75 + other * 0.25);
  }

  function formatTokens(num) {
    if (num < 1000) return num + ' Tokens';
    return (num / 1000).toFixed(1) + 'K Tokens';
  }

  function ensureBadgeMounted() {
    const inputBox = document.querySelector('[data-testid="agent-input-box"]');
    if (!inputBox) return null;

    const controlRow = inputBox.querySelector('.justify-between');
    if (!controlRow) return null;

    const firstChild = controlRow.firstElementChild;
    const mountTarget = (firstChild && firstChild.tagName === 'DIV') ? firstChild : controlRow;

    if (!badgeEl || !badgeEl.isConnected || badgeEl.parentElement !== mountTarget) {
      if (badgeEl && badgeEl.isConnected) {
        badgeEl.remove();
      }
      badgeEl = document.createElement('span');
      badgeEl.id = 'agy-ctx-badge';
      badgeEl.setAttribute('data-code', 'ctx-badge');
      badgeEl.style.cssText = [
        'display: inline-flex',
        'align-items: center',
        'height: 24px',
        'padding: 0 8px',
        'margin-left: 4px',
        'border-radius: 9999px',
        'font-size: 12px',
        'line-height: 24px',
        'font-weight: 400',
        'color: var(--muted-foreground, #888888)',
        'background: color-mix(in srgb, var(--foreground, #888888) 5%, transparent)',
        'user-select: none',
        'white-space: nowrap',
        'flex-shrink: 0',
        'transition: color 0.2s ease, background-color 0.2s ease'
      ].join(';');

      if (mountTarget === controlRow && controlRow.lastElementChild) {
        badgeEl.style.marginRight = 'auto';
        controlRow.insertBefore(badgeEl, controlRow.lastElementChild);
      } else {
        mountTarget.appendChild(badgeEl);
      }
      lastText = '';
      lastTitle = '';
      lastLevel = '';
    }
    return badgeEl;
  }

  function extractDomHints(convView) {
    if (!convView) return { cascadeId: '', userSnippets: [] };

    let cascadeId = '';
    const rawCid = convView.getAttribute('data-cascade-id') || '';
    const cidMatch = rawCid.match(UUID_RE) || (window.location.href || '').match(UUID_RE);
    if (cidMatch) {
      cascadeId = cidMatch[0];
    } else {
      const anyCidEl = document.querySelector('[data-cascade-id]');
      if (anyCidEl) {
        const m = (anyCidEl.getAttribute('data-cascade-id') || '').match(UUID_RE);
        if (m) cascadeId = m[0];
      }
    }

    const stepEls = convView.querySelectorAll('[data-testid="user-input-step"]');
    const snippets = [];
    for (let i = 0; i < stepEls.length; i++) {
      const stepEl = stepEls[i];
      if (stepEl.closest('.sticky') && !stepEl.closest('[role="article"]')) {
        continue;
      }
      const textEl = stepEl.querySelector('.whitespace-pre-wrap, [data-quotable="true"]') || stepEl;
      const txt = (textEl.innerText || textEl.textContent || '').replace(/\\s+/g, ' ').trim();
      if (txt && snippets[snippets.length - 1] !== txt) {
        snippets.push(txt);
      }
    }
    return { cascadeId, userSnippets: snippets };
  }

  async function updateContextBadge() {
    if (isUpdating || document.visibilityState === 'hidden') return;
    const badge = ensureBadgeMounted();
    if (!badge) return;

    isUpdating = true;
    try {
      const convView = document.querySelector('[data-testid="conversation-view"]');
      const editorEl = document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]');
      const draftText = editorEl ? (editorEl.innerText || '').trim() : '';
      const draftTokens = estimateTokens(draftText);

      let turns = 0;
      let tokens = draftTokens;
      let compactions = 0;
      let isOfficial = false;
      let tokenDetail = null;

      if (convView) {
        const hints = extractDomHints(convView);
        if (hints.cascadeId || hints.userSnippets.length > 0) {
          try {
            const stats = await ipc.invoke('agy:get-context-stats', hints);
            if (stats && stats.found) {
              turns = stats.userTurns;
              compactions = stats.compactions || 0;
              if (stats.lastTokens && stats.lastTokens.total > 0) {
                tokens = stats.lastTokens.total + draftTokens;
                tokenDetail = stats.lastTokens;
                isOfficial = true;
              } else {
                tokens = estimateTokens(convView.innerText || '') + draftTokens;
              }
            } else {
              turns = hints.userSnippets.length;
              tokens = estimateTokens(convView.innerText || '') + draftTokens;
            }
          } catch (_) {
            turns = hints.userSnippets.length;
            tokens = estimateTokens(convView.innerText || '') + draftTokens;
          }
        }
      }

      const prefix = isOfficial ? '' : '~';
      const text = (turns === 0 && tokens === 0)
        ? '新对话 · 0 Tokens'
        : '对话 ' + turns + ' 轮 · ' + prefix + formatTokens(tokens) + (compactions > 0 ? ' · 已压缩 ' + compactions + ' 次' : '');

      let title = '当前会话：共 ' + turns + ' 轮问答' + (isOfficial ? '（官方真实记录）' : '') + '\\n';
      if (isOfficial && tokenDetail) {
        title += '真实上下文总长：' + tokens.toLocaleString() + ' Tokens\\n' +
          '  ├─ 缓存读取 (Cache)：' + tokenDetail.cache.toLocaleString() + ' Tokens\\n' +
          '  ├─ 新增输入 (Input)：' + tokenDetail.input.toLocaleString() + ' Tokens\\n' +
          '  └─ 模型输出 (Output)：' + tokenDetail.output.toLocaleString() + ' Tokens\\n';
      } else {
        title += '预估上下文：约 ' + tokens.toLocaleString() + ' Tokens\\n';
      }
      if (compactions > 0) {
        title += '自动压缩检查点：' + compactions + ' 次\\n';
      }
      title += '颜色档位：<${warnK}K 正常 | ${warnK}K~${highK}K 偏高(黄) | ${highK}K+ 临近自动压缩(红)\\n';
      title += '提示：切换无关话题时可输入 /compact 手动压缩上下文';

      let level = 'normal';
      if (tokens >= HIGH_TOKENS) level = 'high';
      else if (tokens >= WARN_TOKENS) level = 'warn';

      if (text !== lastText) {
        badge.textContent = text;
        lastText = text;
      }
      if (title !== lastTitle) {
        badge.title = title;
        lastTitle = title;
      }
      if (level !== lastLevel) {
        if (level === 'high') {
          badge.style.color = '#ef4444';
          badge.style.background = 'color-mix(in srgb, #ef4444 10%, transparent)';
        } else if (level === 'warn') {
          badge.style.color = '#f59e0b';
          badge.style.background = 'color-mix(in srgb, #f59e0b 10%, transparent)';
        } else {
          badge.style.color = 'var(--muted-foreground, #888888)';
          badge.style.background = 'color-mix(in srgb, var(--foreground, #888888) 5%, transparent)';
        }
        lastLevel = level;
      }
    } finally {
      isUpdating = false;
    }
  }

  function bootContextBadge() {
    updateContextBadge();
    setInterval(updateContextBadge, 1200);
    document.addEventListener('input', () => setTimeout(updateContextBadge, 150), true);
    window.addEventListener('focus', updateContextBadge);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootContextBadge);
  } else {
    bootContextBadge();
  }
})();
`;

upsertMarkedBlock(preloadPath, PRELOAD_START, PRELOAD_END, preloadSnippet);
console.log('[OK] Injected initContextLengthBadge into dist/preload.js');
