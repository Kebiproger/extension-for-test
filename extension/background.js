/* Firefox loads page.js first; Chromium uses importScripts. */
if (typeof importScripts === 'function') importScripts('page.js');
const api = globalThis.browser ?? globalThis.chrome;
console.info('[coursera-ai] worker started', { version: api.runtime.getManifest().version });

function mountPanel(source) {
  const old = globalThis.__quizAiPanel;
  if (old?.isConnected) { old.remove(); globalThis.__quizAiPanel = null; return false; }
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;top:12px!important;right:12px!important;width:min(440px,calc(100vw - 24px))!important;height:calc(100vh - 24px)!important;z-index:2147483647!important;display:block!important;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const frame = document.createElement('iframe');
  frame.src = source;
  frame.title = 'Ответы с ИИ';
  frame.style.cssText = 'width:100%;height:100%;border:1px solid #51617b;border-radius:16px;background:#101622;box-shadow:0 12px 60px #0008;color-scheme:dark;';
  shadow.append(frame);
  document.documentElement.append(host);
  globalThis.__quizAiPanel = host;
  return true;
}

const CLICK_DEBOUNCE_MS = 1500;
const lastClicks = new Map(); // tabId -> ms; written synchronously before any await

// Claims the click synchronously (the Map is set before the first await), so a
// second event in the same worker sees it. Returns false for a duplicate click.
async function acceptClick(tabId) {
  const key = `click:${tabId}`;
  const now = Date.now();
  const before = lastClicks.get(tabId);
  lastClicks.set(tabId, now);
  let previous = before;
  if (previous === undefined) {
    try { previous = (await api.storage.session.get(key))[key]; } catch { previous = undefined; }
  }
  // A backward clock jump (negative delta) must not block clicks.
  if (Number.isFinite(previous) && now - previous >= 0 && now - previous < CLICK_DEBOUNCE_MS) {
    lastClicks.set(tabId, previous);
    console.debug('[coursera-ai] click ignored', { tabId, sinceMs: now - previous });
    return false;
  }
  console.debug('[coursera-ai] click accepted', { tabId, sinceMs: Number.isFinite(previous) ? now - previous : null });
  await api.storage.session.set({ [key]: now });
  return true;
}

// Clears a claim after a failed open so the next click is not blocked.
async function releaseClick(tabId) {
  lastClicks.delete(tabId);
  await api.storage.session.remove(`click:${tabId}`).catch(() => {});
}

// Diagnostics: only the scheme category and a coarse coursera/non-coursera flag
// are logged. Never the tab URL, path, query, title, panel token or page data.
function schemeOf(url) {
  if (!url) return 'none';
  if (url.startsWith('https://')) return 'https';
  if (url.startsWith('http://')) return 'http';
  return 'other';
}

function isCourseraUrl(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'coursera.org' || host.endsWith('.coursera.org');
  } catch { return false; }
}

// Redacts URLs and token-like strings (a panel UUID is caught by the 24+ rule) before logging.
function safeText(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/[A-Za-z0-9_-]{24,}/g, '<redacted>')
    .slice(0, 200);
}

function warnOpenFailed(tabId, stage, err) {
  console.warn('[coursera-ai] open failed', {
    tabId: tabId ?? null,
    stage,
    name: safeText(err?.name),
    message: safeText(err?.message ?? err),
  });
}

// Page diagnostics (apply mismatch) reach the panel only after this check. Keys come from fixed lists and values are
// numbers, booleans or one of the fixed part labels. Anything else from the page is dropped; no page string passes.
const PAGE_DIAG_PARTS = ['count', 'text', 'kind', 'optCount', 'optText', 'other'];
const PAGE_DIAG_NUMBERS = ['expected', 'got', 'differing', 'firstDiff', 'textLenOld', 'textLenNew', 'commonPrefix', 'commonSuffix', 'oldTail'];
const PAGE_DIAG_SHAPE = ['oldDigits', 'newDigits', 'oldLetters', 'newLetters', 'oldOther', 'newOther'];
const isCountValue = (value, min) => Number.isFinite(value) && value >= min && value <= 1000000;
function pageDiagFrom(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.getPrototypeOf(raw) !== Object.prototype) return undefined;
  if (!PAGE_DIAG_PARTS.includes(raw.part)) return undefined;
  const out = { part: raw.part };
  for (const key of PAGE_DIAG_NUMBERS) if (isCountValue(raw[key], key === 'firstDiff' ? -1 : 0)) out[key] = raw[key];
  if (raw.optIndex === null || isCountValue(raw.optIndex, 0)) out.optIndex = raw.optIndex;
  for (const key of ['optionsEqual', 'unsettled', 'keyOrderSame', 'canonSame']) if (typeof raw[key] === 'boolean') out[key] = raw[key];
  if (raw.diffShape && typeof raw.diffShape === 'object' && !Array.isArray(raw.diffShape)) {
    const shape = {};
    for (const key of PAGE_DIAG_SHAPE) if (isCountValue(raw.diffShape[key], 0)) shape[key] = raw.diffShape[key];
    out.diffShape = shape;
  }
  return out;
}

api.action.onClicked.addListener((tab) => {
  const url = tab?.url ?? '';
  const tabId = tab?.id;
  const scheme = schemeOf(url);
  const coursera = (scheme === 'http' || scheme === 'https') && isCourseraUrl(url);
  console.debug('[coursera-ai] click received', { tabId: tabId ?? null, hasUrl: url !== '', scheme, coursera });
  let stage = 'unknown';
  (async () => {
    if (!Number.isInteger(tabId)) {
      console.debug('[coursera-ai] click skipped', { tabId: null, reason: 'no-tab-id' });
      return;
    }
    if (scheme !== 'http' && scheme !== 'https') {
      console.debug('[coursera-ai] click skipped', { tabId, reason: 'unsupported-scheme' });
      return;
    }
    if (!coursera) {
      console.debug('[coursera-ai] click skipped', { tabId, reason: 'not-coursera' });
      stage = 'badge';
      await api.action.setBadgeText({ tabId, text: '!' });
      await api.action.setTitle({ tabId, title: 'Открой тест любого курса Coursera' });
      return;
    }
    stage = 'storage-set';
    if (!(await acceptClick(tabId))) return;
    stage = 'badge';
    await api.action.setBadgeText({ tabId, text: '' });
    await api.action.setTitle({ tabId, title: 'Решить тест с ИИ' });
    const token = crypto.randomUUID();
    const key = `panel:${tabId}`;
    stage = 'storage-set';
    await api.storage.session.set({ [key]: { token, origin: new URL(url).origin } });
    try {
      const source = api.runtime.getURL(`app.html?tab=${tabId}#${token}`);
      stage = 'execute-script';
      const result = await api.scripting.executeScript({ target: { tabId }, func: mountPanel, args: [source] });
      if (result?.[0]?.result === undefined) {
        console.warn('[coursera-ai] mount returned no result', { tabId });
        throw new Error('mount returned no result');
      }
      const mounted = Boolean(result[0].result);
      console.debug('[coursera-ai] panel', { tabId, state: mounted ? 'mounted' : 'toggled off' });
      if (!mounted) {
        stage = 'storage-set';
        await api.storage.session.remove(key);
      }
    } catch (err) {
      warnOpenFailed(tabId, stage, err);
      stage = 'storage-set';
      await releaseClick(tabId);
      await api.storage.session.remove(key);
      stage = 'badge';
      await api.action.setBadgeText({ tabId, text: '!' });
      await api.action.setTitle({ tabId, title: 'Этот браузер не разрешает открыть панель на этой странице' });
    }
  })().catch((err) => {
    warnOpenFailed(tabId, stage, err);
    if (Number.isInteger(tabId)) releaseClick(tabId);
  });
});

api.tabs.onRemoved.addListener((tabId) => {
  lastClicks.delete(tabId);
  api.storage.session.remove([`panel:${tabId}`, `click:${tabId}`]).catch(() => {});
});

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.channel !== 'quiz-ai-panel') return false;
  (async () => {
    const ownPage = new URL(api.runtime.getURL('app.html'));
    let senderUrl;
    try { senderUrl = new URL(sender.url); } catch { throw new Error('Нет доступа к панели.'); }
    if (sender.id !== api.runtime.id || senderUrl.protocol !== ownPage.protocol || senderUrl.host !== ownPage.host || senderUrl.pathname !== ownPage.pathname || !Number.isInteger(message.tabId) || (sender.tab && sender.tab.id !== message.tabId)) throw new Error('Нет доступа к панели.');
    const key = `panel:${message.tabId}`;
    const record = (await api.storage.session.get(key))[key];
    if (!record || record.token !== message.token) throw new Error('Панель устарела. Открой её значком расширения.');
    const tab = await api.tabs.get(message.tabId);
    if (!tab.url || new URL(tab.url).origin !== record.origin) throw new Error('Страница изменилась. Открой панель заново.');
    if (message.operation === 'context') return true;
    if (message.operation === 'close') {
      await api.storage.session.remove(key);
      await api.scripting.executeScript({ target: { tabId: message.tabId }, func: () => { globalThis.__quizAiPanel?.remove(); globalThis.__quizAiPanel = null; } });
      return true;
    }
    if (!['collect', 'inspect', 'apply'].includes(message.operation)) throw new Error('Неизвестная команда.');
    let result;
    try {
      result = await api.scripting.executeScript({ target: { tabId: message.tabId }, func: pageTask, args: [message.operation, message.questions ?? null, message.answers ?? null] });
    } catch { throw new Error('Нет доступа к странице. После перехода открой панель значком расширения заново.'); }
    if (!result[0]?.result) throw new Error('Не удалось прочитать страницу.');
    if (result[0].result.pageError) throw Object.assign(new Error(result[0].result.pageError), { code: result[0].result.pageCode, pageDiag: result[0].result.pageDiag });
    if (message.operation === 'apply') {
      // Only numbers and a boolean cross to the panel from a successful apply.
      const applied = result[0].result;
      return {
        count: isCountValue(applied.count, 0) ? applied.count : 0, changed: isCountValue(applied.changed, 0) ? applied.changed : 0,
        text: isCountValue(applied.text, 0) ? applied.text : 0, filled: isCountValue(applied.filled, 0) ? applied.filled : 0,
        keyOrderDiffered: applied.keyOrderDiffered === true,
      };
    }
    return result[0].result;
  })().then((data) => respond({ ok: true, data }), (error) => {
    const changed = error?.code === 'questions-changed';
    const pageDiag = changed ? pageDiagFrom(error.pageDiag) : undefined;
    respond({
      ok: false,
      error: error.message || 'Не удалось обработать команду. Открой панель заново.',
      // Only known codes cross to the panel; the rest of the error stays in the worker.
      ...(changed ? { code: 'questions-changed', ...(pageDiag ? { pageDiag } : {}) } : {}),
    });
  });
  return true;
});
