import { ALL_IMAGES_MESSAGE, BRIDGE_DEFAULT_PORT, BRIDGE_PERMISSION, CANCELLED, PRESETS, USER_CHAR_LIMIT, bridgePort, bridgeUrl, buildPayload, endpointFor, endpointInfo, fail, formatDiagnostics, normalizeMaskTerms, permissionOf, providerOf, remapAnswersWhy, requestAllAnswers, safeEndpoint, shortBrowser } from './answers.js';

const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const params = new URL(location.href);
const tabId = Number(params.searchParams.get('tab'));
const token = params.hash.slice(1);
const STEPS = ['collect', 'request', 'apply'];
const STEP_OF_STAGE = { collect: 'collect', request: 'request', context: 'apply', apply: 'apply' };
const STATE_LABEL = { pending: 'ожидание', active: 'в работе', done: 'готово', failed: 'ошибка', cancelled: 'отменено' };
// Stable code from page.js (carried by background.js). The message is the user-facing text and is never matched.
const QUESTIONS_CHANGED = 'questions-changed';
const QUESTIONS_CHANGED_MESSAGE = 'Вопросы изменились во время запроса. Запусти решение заново.';
// The browser permission prompt can wait for the user; stop waiting so the panel never stays busy forever.
const PERMISSION_TIMEOUT_MS = 120000;
// Kind of failure for errors that come from page commands or flow stages without a kind.
const KIND_OF_STAGE = { init: 'init', settings: 'settings', save: 'settings', collect: 'page', context: 'page', apply: 'page', request: 'unknown' };
const CATEGORIES = {
  overloaded: { title: 'Провайдер перегружен', steps: ['Подожди 1–2 минуты и нажми «Повторить».', 'Или выбери более лёгкую модель и нажми «Сохранить».'], actions: ['retry', 'model'] },
  server: { title: 'Ошибка на стороне провайдера', steps: ['Повтори запрос через несколько минут.', 'Если ошибка повторяется, проверь статус сервиса провайдера.'], actions: ['retry'] },
  auth: { title: 'Неверный ключ', steps: ['Проверь API-ключ в кабинете провайдера (ссылка «Где взять ключ» в «Подключение ИИ»).', 'Создай новый ключ и сохрани его в «Подключение ИИ».'], actions: ['key'] },
  model: { title: 'Модель не найдена', steps: ['Укажи точный ID доступной модели у провайдера.', 'Нажми «Сохранить» в «Подключение ИИ».'], actions: ['model'] },
  no_model: { title: 'Модель не указана', steps: ['Укажи ID модели в «Подключение ИИ».', 'Нажми «Сохранить».'], actions: ['model'] },
  quota: { title: 'Квота исчерпана', steps: ['Проверь лимиты и тариф проекта у провайдера.', 'Подожди сброса лимита или выбери другую модель.'], actions: ['model'] },
  region: { title: 'Регион не поддерживается', steps: ['Проверь доступность API для своего региона и проекта у провайдера.'], actions: [] },
  billing: { title: 'Ограничение оплаты', steps: ['Проверь статус оплаты и тарифа у провайдера.'], actions: [] },
  bad_request: { title: 'Провайдер отклонил запрос', steps: ['Проверь полный адрес API и ID модели.'], actions: ['endpoint'] },
  not_found: { title: 'Адрес API не найден', steps: ['Проверь полный адрес API.', 'Проверь ID модели.'], actions: ['endpoint'] },
  network: { title: 'Нет сети / нет ответа', steps: ['Проверь подключение к интернету и доступ расширения к домену API.', 'Повтори запрос.'], actions: ['retry'] },
  body: { title: 'Ответ прервался', steps: ['Повтори запрос после проверки сети.'], actions: ['retry'] },
  timeout: { title: 'Таймаут', steps: ['Выбери более быструю модель.', 'Повтори запрос позже.'], actions: ['retry', 'model'] },
  cancel: { title: 'Отменено', steps: ['Ответы на странице не изменены.', 'Нажми «Решить все вопросы», чтобы начать заново.'], actions: ['retry'] },
  invalid_json: { title: 'Ответ ИИ не прошёл проверку', steps: ['Повтори запрос: ИИ иногда возвращает неполный ответ.', 'Если повторяется, выбери другую модель.'], actions: ['retry', 'model'] },
  invalid_answer: { title: 'Ответ ИИ не прошёл проверку', steps: ['Повтори запрос: ИИ иногда возвращает неполный ответ.', 'Если повторяется, выбери другую модель.'], actions: ['retry', 'model'] },
  empty: { title: 'Вопросы не найдены', steps: ['Открой страницу с вопросами и нажми «Найти все вопросы».'], actions: ['retry'] },
  page: { title: 'Страница не распознана', steps: ['Открой страницу теста Coursera и обнови её.', 'Нажми «Найти все вопросы», чтобы проверить распознавание.'], actions: ['retry'] },
  settings: { title: 'Проверь настройки подключения', steps: ['Открой «Подключение ИИ» и проверь адрес API и ключ.', 'Нажми «Сохранить», чтобы подтвердить доступ к домену.'], actions: ['endpoint'] },
  too_large: { title: 'Тест слишком большой', steps: ['Раздели тест на части и реши их по отдельности.'], actions: [] },
  images: { title: 'Картинки без описания', steps: ['ИИ не получает картинки, поэтому такие вопросы не отправляются.', 'Реши их вручную. Если все вопросы с картинками, запрос не отправляется.'], actions: [] },
  init: { title: 'Панель не подключилась', steps: ['Закрой панель и открой её снова значком расширения на странице теста.', 'Обнови страницу теста.', 'Если ошибка связана с хранилищем браузера, обнови браузер.'], actions: ['options'] },
  unknown: { title: 'Действие не выполнено', steps: ['Повтори действие.', 'Если ошибка повторяется, скопируй диагностику для поддержки.'], actions: ['retry'] },
  bridge_down: { title: 'Мост не запущен', steps: ['Запусти мост: Linux — `bash bridge/start.sh`, Windows — `bridge\\start.bat`. Не закрывай окно моста.', 'Проверь порт моста в «Подключение ИИ» и разреши расширению доступ к 127.0.0.1, если браузер его запросит.'], actions: ['bridge-port', 'retry'] },
  bridge_auth: { title: 'Мост отклонил запрос', steps: ['Скопируй токен из окна моста (bridge.py или start.bat) и вставь его в «Токен моста».', 'Токен меняется при каждом запуске моста: после перезапуска сохрани новый.'], actions: ['key'] },
  mask: { title: 'Список масок повреждён', steps: ['Введи список заново в блоке «Приватность: что не отправлять ИИ» и нажми «Сохранить список».'], actions: [] },
};
const MASK_BROKEN_MESSAGE = 'Сохранённый список масок повреждён. Введите заново и нажмите «Сохранить».';
let authorized = false;
let settingsReady = false;
let busy = false;
let cancellation;
let current = null;
let stage = 'init';
// Keys and the saved settings. `store` mirrors storage.local after each load or save; `customDraft` keeps the typed custom address.
let store = { settings: null, apiKeys: {}, customKey: null };
let saved = null;
let customDraft = '';
let activeKey = '';
let questionCount = 0;
// Numbers and labels from the last questions-changed refusal (page diagnostics plus remap outcome). Never question text.
let changeDiag = null;
// Last collected list (inspect or solve), reused by the privacy preview. Question text stays in memory only.
let lastCollected = null;
let countdown = null;
let copyTimer;

const status = (message, tone = '') => {
  $('status').textContent = message;
  $('status').dataset.tone = tone;
};
function controls() {
  document.querySelectorAll('button, input, select').forEach((el) => {
    if (['open-settings', 'summary'].includes(el.id) || el.dataset.always) el.disabled = false;
    else if (el.id === 'close') el.disabled = !authorized;
    else if (el.id === 'cancel') el.disabled = !cancellation;
    else if (['solve', 'inspect', 'preview'].includes(el.id)) el.disabled = !authorized || busy;
    // Settings fields stay editable while a save waits for the browser permission prompt:
    // disabling them drops focus and blocks typing and paste until the prompt is answered.
    else if (el.form?.id === 'settings' && el.tagName !== 'BUTTON') el.disabled = !settingsReady;
    else el.disabled = !settingsReady || busy;
  });
  $('cancel').hidden = !cancellation;
  $('settings-hint').hidden = settingsReady;
}
async function command(operation, questions, answers) {
  let response;
  try {
    response = await api.runtime.sendMessage({ channel: 'quiz-ai-panel', tabId, token, operation, questions, answers });
  } catch { throw new Error('Связь с расширением потеряна. Перезагрузи страницу и открой панель заново.'); }
  if (!response?.ok) {
    const error = new Error(response?.error ?? 'Панель недоступна. Открой её значком расширения.');
    if (response?.code) error.code = response.code;
    if (response?.pageDiag) error.pageDiag = response.pageDiag;
    throw error;
  }
  return response.data;
}
function withTimeout(promise, ms, message) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function setStore(next) {
  store = next;
  saved = next.settings ?? null;
}
// Keys live in storage.local (this profile only, never sync): `apiKeys` maps preset ids to keys and `customKey`
// keeps the custom key with the endpoint it was saved for. Versions up to 0.4.0 kept one `apiKey`. It moves once,
// to the provider of the saved settings, in the same write that sets the `migrated` marker. Later reads only delete
// a leftover `apiKey` (local, or the 0.2.x copy in storage.session); they never assign it again.
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isKey = (value) => typeof value === 'string' && value.length > 0;
// Settings from any version: the provider is detected, `model` is kept and `models` gets that provider's model.
function normalizeSettings(raw) {
  if (!isObject(raw)) return null;
  const provider = providerOf(raw);
  const model = typeof raw.model === 'string' ? raw.model : '';
  const models = isObject(raw.models) ? raw.models : {};
  return { ...raw, provider, model, models: { ...models, [provider]: typeof models[provider] === 'string' ? models[provider] : model } };
}
// Only well-formed entries survive: preset keys under known ids (never 'custom') and a custom slot with string fields.
function presetKeys(raw) {
  if (!isObject(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([id, key]) => id !== 'custom' && Object.hasOwn(PRESETS, id) && isKey(key)));
}
function customSlot(raw) {
  return isObject(raw) && typeof raw.endpoint === 'string' && isKey(raw.key) ? { endpoint: raw.endpoint, key: raw.key } : null;
}
async function loadStore() {
  const stored = await api.storage.local.get(['settings', 'apiKey', 'apiKeys', 'customKey', 'migrated']);
  const { apiKey: sessionKey } = await api.storage.session.get('apiKey');
  const settings = normalizeSettings(stored.settings);
  const state = { settings, apiKeys: presetKeys(stored.apiKeys), customKey: customSlot(stored.customKey) };
  const leftovers = stored.apiKey !== undefined || sessionKey !== undefined;
  // Assigned only while the marker is absent. A legacy key without settings has no provider to bind to, so it is dropped.
  if (leftovers && stored.migrated !== true && settings) {
    const legacy = isKey(stored.apiKey) ? stored.apiKey : (isKey(sessionKey) ? sessionKey : '');
    if (legacy && settings.provider === 'custom') {
      // The custom key is bound to the address it was saved with; an invalid stored address cannot be bound.
      if (!state.customKey) { try { state.customKey = { endpoint: endpointFor(settings), key: legacy }; } catch { /* No valid address to bind: dropped. */ } }
    } else if (legacy && !state.apiKeys[settings.provider]) {
      state.apiKeys[settings.provider] = legacy;
    }
  }
  const changed = JSON.stringify(settings) !== JSON.stringify(stored.settings ?? null);
  if (!leftovers && !changed) return state;
  // One write for the maps and the marker, then the legacy fields go. A failed remove throws, and the next read retries it.
  await api.storage.local.set({ settings, apiKeys: state.apiKeys, customKey: state.customKey, ...(leftovers ? { migrated: true } : {}) });
  if (leftovers) {
    await api.storage.local.remove('apiKey');
    await api.storage.session.remove('apiKey');
  }
  return state;
}
// A preset key is looked up by provider id only. The custom key is returned only for the endpoint it was saved with.
function storedKey(provider, endpoint, state = store) {
  if (provider !== 'custom') return typeof state.apiKeys[provider] === 'string' ? state.apiKeys[provider] : '';
  const slot = state.customKey;
  return slot && slot.endpoint === endpoint && typeof slot.key === 'string' ? slot.key : '';
}
// Endpoint a saved key would be sent to, or '' when the saved settings do not resolve to a valid one.
function safeEndpointFor(settings) {
  try { return endpointFor(settings); } catch { return ''; }
}
// Loopback URL shown for the bridge from the port field; '' while the port is not valid.
function bridgeField() {
  try { return bridgeUrl($('bridge-port').value.trim()); } catch { return ''; }
}
// Normalized endpoint of the form's provider; '' while a custom address is incomplete.
function formEndpoint(provider = $('provider').value) {
  if (provider === 'bridge') return bridgeField();
  if (provider !== 'custom') return PRESETS[provider].endpoint;
  try { return endpointInfo($('endpoint').value.trim()).url; } catch { return ''; }
}
// Target of the bridge from the port field: the loopback URL and its grant. The port is validated; nothing else is read.
function bridgeTarget() {
  const port = bridgePort($('bridge-port').value.trim());
  return { url: bridgeUrl(port), permission: BRIDGE_PERMISSION, port };
}
// Host permission for a provider's address, or '' when it is not valid. The bridge grant is the loopback host.
function grantFor(provider, endpoint) {
  try { return permissionOf(provider, endpoint); } catch { return ''; }
}
// Host permission of saved settings, resolved the same way as a request (preset endpoints are fixed).
function grantOfSettings(settings) {
  try { return permissionOf(providerOf(settings), endpointFor(settings)); } catch { return ''; }
}
// A host grant stays while any saved key or the saved settings still use that host.
function grantInUse(grant, state) {
  const used = Object.keys(state.apiKeys)
    .filter((id) => Object.hasOwn(PRESETS, id) && state.apiKeys[id])
    .map((id) => grantFor(id, PRESETS[id].endpoint));
  if (state.customKey?.key) used.push(grantFor('custom', state.customKey.endpoint));
  if (state.settings) used.push(grantOfSettings(state.settings));
  return used.includes(grant);
}

function renderSummary() {
  const endpoint = saved ? safeEndpointFor(saved) : '';
  const provider = saved ? PRESETS[providerOf(saved)].name : 'провайдер не настроен';
  const host = endpoint ? new URL(endpoint).host : 'адрес не задан';
  const hasKey = Boolean(endpoint) && Boolean(storedKey(providerOf(saved), endpoint));
  const model = saved?.model || (saved && providerOf(saved) === 'bridge' ? 'модель: auto' : 'модель не указана');
  $('summary').textContent = `${provider} • ${model} • ${hasKey ? (providerOf(saved) === 'bridge' ? 'токен сохранён' : 'ключ сохранён') : (providerOf(saved) === 'bridge' ? 'токена нет' : 'ключа нет')} • ${host}`;
}

function clearError() {
  changeDiag = null;
  $('error').hidden = true;
  $('error').dataset.kind = '';
  $('error-actions').replaceChildren();
  $('error-steps').replaceChildren();
  $('diag').textContent = '';
}
function button(label, onClick, { primary = false, always = false } = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.className = primary ? '' : 'secondary';
  if (always) el.dataset.always = '1';
  el.addEventListener('click', onClick);
  return el;
}
function openConnection(target) {
  $('connection').open = true;
  $(target).focus();
}
function retry() {
  if (current && !busy && settingsReady) run(current.job, current.options);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* Fall back to the textarea copy below. */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  try {
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
async function copyDiagnostics(event) {
  const el = event.currentTarget;
  const ok = await copyText($('diag').textContent);
  el.textContent = ok ? 'Скопировано ✓' : 'Не удалось скопировать';
  status(ok ? 'Диагностика скопирована. Вставь её в сообщение поддержке.' : 'Не удалось скопировать диагностику. Выдели текст в блоке «Подробности для поддержки» вручную.', ok ? 'done' : '');
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { el.textContent = 'Скопировать диагностику'; }, 1500);
}
function showError(error) {
  stopCountdown();
  const kind = error.kind ?? KIND_OF_STAGE[stage] ?? 'unknown';
  const category = CATEGORIES[kind] ?? CATEGORIES.unknown;
  const message = error.message || 'Ошибка расширения.';
  const diag = error.diag ?? {};
  const step = STEP_OF_STAGE[stage];
  clearTimeout(copyTimer);
  if (step && STEPS.includes(step) && !$('stepper').hidden) {
    if (kind === 'cancel') setStep(step, 'cancelled', 'решение отменено');
    else setStep(step, 'failed', category.title);
  }
  const diagText = formatDiagnostics({
    version: api.runtime.getManifest?.().version ?? 'неизвестно',
    browser: shortBrowser(navigator.userAgent),
    time: new Date().toISOString(),
    stage, kind,
    httpStatus: diag.httpStatus ?? undefined,
    providerStatus: diag.providerStatus,
    providerCode: diag.providerCode,
    model: saved?.model || undefined,
    endpoint: saved ? safeEndpoint(safeEndpointFor(saved)) : undefined,
    retries: diag.retries,
    elapsedSec: diag.elapsedMs === undefined ? undefined : Math.round(diag.elapsedMs / 1000),
    batch: diag.batch, batches: diag.batches,
    questions: questionCount || undefined,
    online: navigator.onLine,
    change: changeDiag ?? undefined,
    message: message.slice(0, 200),
  }, [...Object.values(store.apiKeys), store.customKey?.key, activeKey, $('key').value.trim()]);
  $('error').dataset.kind = kind;
  $('error-title').textContent = category.title;
  $('error-message').textContent = message;
  $('error-steps').replaceChildren(...category.steps.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  // Retry only makes sense when a run was started on a ready panel.
  const canRetry = Boolean(current) && settingsReady;
  const actions = category.actions.filter((action) => action !== 'retry' || canRetry).map((action, index) => {
    const primary = index === 0;
    if (action === 'retry') return button('Повторить', retry, { primary });
    if (action === 'model') return button('Сменить модель', () => openConnection('model'), { primary });
    if (action === 'options') return button('Открыть настройки ключа', () => api.runtime.openOptionsPage().catch(() => status('Открой настройки расширения через менеджер дополнений браузера.')), { primary });
    return button('Открыть подключение', () => openConnection(action), { primary });
  });
  actions.push(button('Скопировать диагностику', copyDiagnostics, { always: true }));
  $('error-actions').replaceChildren(...actions);
  $('diag').textContent = diagText;
  $('error').hidden = false;
  // Do not steal focus from a settings field the user is typing in.
  const active = document.activeElement;
  if (!($('settings').contains(active) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))) $('error').focus();
}

function resetStepper() {
  $('stepper').hidden = false;
  for (const id of STEPS) setStep(id, 'pending');
}
function setStep(id, state, detail = '') {
  const item = document.querySelector(`#stepper [data-step="${id}"]`);
  item.dataset.state = state;
  item.querySelector('.step-state').textContent = STATE_LABEL[state];
  item.querySelector('.step-detail').textContent = detail;
}
// Retry label for 429/503/504. The bridge's 429 and 503 mean all CLIs are limited or none is available, so its wording differs.
function retryLabel(code, bridge) {
  if (bridge && [429, 503, 504].includes(code)) return 'Мост: лимит или таймаут';
  return [503, 529].includes(code) ? 'Провайдер перегружен' : 'Временная ошибка провайдера';
}
function stopCountdown() {
  if (countdown) { clearInterval(countdown); countdown = null; }
}
function startCountdown({ status: code, attempt, max, delayMs, bridge = false }) {
  stopCountdown();
  const label = retryLabel(code, bridge);
  let left = Math.max(1, Math.round(delayMs / 1000));
  const show = () => setStep('request', 'active', `${label} (HTTP ${code}), повтор ${attempt}/${max} через ${left} сек…`);
  show();
  countdown = setInterval(() => {
    left -= 1;
    if (left > 0) show();
    else { stopCountdown(); setStep('request', 'active', `${label} (HTTP ${code}), повтор ${attempt}/${max}…`); }
  }, 1000);
}

async function run(job, options = {}) {
  if (busy || !settingsReady || (options.requiresPage && !authorized)) return;
  current = { job, options };
  clearError();
  busy = true;
  stage = options.stage ?? 'init';
  controls();
  try { await job(); }
  catch (error) { showError(error); }
  finally { stopCountdown(); cancellation = null; busy = false; controls(); }
}
// Numbers are positions in the collected list (1-based), so they stay the same when questions are skipped.
function render({ questions, skipped }) {
  $('questions').replaceChildren();
  $('count').textContent = `Найдено вопросов: ${questions.length}`;
  $('warning').textContent = skipped ? `Ещё ${skipped} элементов (переключателей или полей ввода) не удалось связать с вопросами. Это могут быть служебные флажки, поля в вопросах с несколькими полями или пропущенные вопросы — сверь список с тестом.` : '';
  questions.forEach((q, index) => {
    const item = document.createElement('li');
    const number = document.createElement('span');
    number.textContent = `№${index + 1} `;
    const title = document.createElement('strong');
    title.textContent = q.text;
    const description = document.createElement('div');
    description.textContent = q.kind === 'text' ? 'Поле ввода · ответ вводится текстом' : `${q.multiple ? 'Несколько ответов' : 'Один ответ'} · ${q.options.length} вариантов`;
    item.append(number, title, description);
    if (q.needsImage) {
      const tag = document.createElement('div');
      tag.className = 'tag';
      tag.textContent = 'картинка без описания: ИИ её не видит, реши вручную';
      item.append(tag);
    }
    $('questions').append(item);
  });
}
// Numbers only (positions of skipped questions). Question text is never part of this line.
function skippedLine(questions) {
  const numbers = questions.flatMap((q, index) => (q.needsImage ? [index + 1] : []));
  if (!numbers.length) return 'Пропущено вопросов с картинками: 0.';
  return `Пропущено вопросов с картинками: ${numbers.length} (${numbers.map((n) => `№${n}`).join(', ')}). Реши их вручную.`;
}
// Masking list and checkbox live in storage.local only. Terms are never written to status, logs or diagnostics.
// A corrupt stored list sets `maskBroken`: solve and preview then stop (fail closed) until the list is saved again.
let maskBroken = false;
async function loadMask() {
  const stored = await api.storage.local.get(['maskTerms', 'maskWords']);
  const words = stored.maskWords !== false;
  try {
    if (stored.maskTerms !== undefined && !Array.isArray(stored.maskTerms)) throw new Error('corrupt');
    const terms = normalizeMaskTerms(stored.maskTerms ?? []);
    maskBroken = false;
    return { terms, words };
  } catch {
    maskBroken = true;
    return { terms: [], words };
  }
}
// Preview text, built from the payload object that the request also uses (buildPayload). Only labels are added here.
function describePayload(payload, settings) {
  const largest = Math.max(0, ...payload.batches.map((batch) => batch.user.length));
  const lines = [
    `Провайдер: ${payload.provider ? PRESETS[payload.provider].name : 'не настроен'}`,
    `Хост API: ${payload.host || 'не задан'}`,
    `Модель: ${settings?.model || (payload.provider === 'bridge' ? 'auto (по умолчанию для моста)' : 'не указана')}`,
    `Вопросов в запросе: ${payload.sent}${payload.skipped.length ? `; пропущено с картинками: ${payload.skipped.length} (${payload.skipped.map((n) => `№${n}`).join(', ')})` : ''}`,
    `Из них с полем ввода (kind: "text"): ${payload.batches.reduce((total, batch) => total + batch.questions.filter((q) => q.kind === 'text').length, 0)}`,
    `Запросов (частей): ${payload.batches.length}`,
    `Символов всего: ${payload.chars} (лимит одного запроса: ${USER_CHAR_LIMIT}; самая большая часть: ${largest})`,
    `Замаскировано фрагментов из списка: ${payload.masked.terms}; адресов e-mail: ${payload.masked.emails}`,
  ];
  // Only one request's text is limited: the total is shown as information, not as a rejection.
  if (largest > USER_CHAR_LIMIT) lines.push(`Внимание: самая большая часть (один запрос) больше ${USER_CHAR_LIMIT} символов. Запрос будет отклонён до отправки; раздели тест на части.`);
  if (payload.provider === 'bridge') lines.push('Локальный мост передаст этот текст CLI, а CLI отправит его своему облачному провайдеру по твоей подписке.');
  if (payload.duplicated) lines.push(`Предупреждение: после маскировки у ${payload.duplicated} вопросов варианты стали одинаковыми; ИИ может их не различить.`);
  if (payload.longQuestions || payload.longOptions) lines.push(`Внимание: вопросов с текстом длиннее 1500 символов: ${payload.longQuestions}; вариантов длиннее 500: ${payload.longOptions}. Возможно, в текст попал лишний блок страницы.`);
  if (!payload.batches.length) {
    lines.push('', 'Запрос не будет отправлен: все вопросы с картинками без описания.');
  } else {
    lines.push('', '=== Системная инструкция (одна для всех частей) ===', payload.system);
    payload.batches.forEach((batch, index) => lines.push('', `=== Часть ${index + 1} из ${payload.batches.length}: содержимое запроса (user) ===`, batch.user));
  }
  return lines.join('\n');
}
// Shows one provider: its fixed endpoint (or the typed custom address), its own last model and its key state.
// A key typed for another provider is never carried over, so the field is cleared here.
function renderProvider(provider) {
  const preset = PRESETS[provider];
  const custom = provider === 'custom';
  const bridge = provider === 'bridge';
  $('provider').value = provider;
  $('endpoint').value = custom ? customDraft : bridge ? bridgeField() : preset.endpoint;
  $('endpoint').readOnly = !custom;
  $('endpoint').required = custom;
  // The bridge shows its port field and a token label; the model is an optional hint.
  $('bridge-port-field').hidden = !bridge;
  $('key-label').textContent = bridge ? 'Токен моста (из окна моста)' : 'API-ключ';
  $('model').value = saved?.models?.[provider] ?? '';
  $('model').placeholder = preset.model;
  $('key').value = '';
  $('provider-note').textContent = preset.note;
  $('key-link').hidden = !preset.keyUrl;
  if (preset.keyUrl) { $('key-link').href = preset.keyUrl; $('key-link').textContent = `Где взять ключ: ${preset.keyLabel}`; }
  updateKeyState();
}
// Whether the form's provider already has a saved key. Only the required flag and placeholder change; typed text stays.
function updateKeyState() {
  const provider = $('provider').value;
  const hasKey = Boolean(storedKey(provider, formEndpoint(provider)));
  $('key').required = !hasKey;
  $('key').placeholder = hasKey ? 'Ключ сохранён: оставь пустым, чтобы не менять' : '';
  return hasKey;
}
$('provider').replaceChildren(...Object.entries(PRESETS).map(([id, preset]) => Object.assign(document.createElement('option'), { value: id, textContent: preset.name })));
$('provider').addEventListener('change', () => {
  if (!$('endpoint').readOnly) customDraft = $('endpoint').value.trim();
  renderProvider($('provider').value);
});
$('endpoint').addEventListener('input', updateKeyState);
$('bridge-port').addEventListener('input', () => { $('endpoint').value = bridgeField(); updateKeyState(); });
$('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  run(async () => {
    stage = 'save';
    const provider = $('provider').value;
    const info = provider === 'bridge' ? bridgeTarget() : endpointInfo(formEndpoint(provider) || $('endpoint').value.trim());
    const model = $('model').value.trim();
    const key = $('key').value.trim();
    if (/[\r\n]/.test(key)) throw new Error('API-ключ должен быть одной строкой.');
    // Checked before the permission prompt: a provider without a saved key and without a typed key stops here.
    // Ordering invariant (0.7.2, ADR 0009): everything above this line is synchronous and reads only the form and the
    // in-memory `store`. No `await` and no storage read may come before `permissions.request`: Firefox expects the
    // request inside the user-input handler (known gotcha; not reproduced in a real Firefox yet, see ADR 0009), while
    // Chrome tolerates a later call. The storage re-reads and checks come after the request.
    let permission;
    try { permission = api.permissions.request({ origins: [info.permission] }); }
    catch { throw new Error('Браузер не разрешил запрос доступа здесь. Нажми «Открыть настройки ключа».'); }
    status('Подтверди доступ к домену API в запросе браузера, чтобы сохранить подключение.');
    const granted = await withTimeout(permission, PERMISSION_TIMEOUT_MS, 'Браузер не ответил на запрос доступа за 2 минуты. Нажми «Сохранить» и подтверди доступ к домену API.');
    if (!granted) throw new Error('Нужен доступ к домену выбранного API.');
    // Access is granted: if the save fails from here on, drop the new host unless a saved key or the saved settings still use it.
    try {
      const state = await loadStore();
      if (!key && !storedKey(provider, info.url, state)) throw new Error('Введи API-ключ для этого провайдера.');
      const apiKeys = { ...state.apiKeys };
      let customKey = state.customKey;
      // Only the selected provider's slot changes; other providers keep their keys.
      if (key) {
        if (provider === 'custom') customKey = { endpoint: info.url, key };
        else apiKeys[provider] = key;
      }
      const previous = state.settings;
      // The bridge port survives a switch to another provider, so switching back keeps it.
      const bridgeKeep = provider === 'bridge' ? info.port : previous?.bridgePort;
      const settings = {
        provider, endpoint: info.url, model, models: { ...(previous?.models ?? {}), [provider]: model },
        ...(bridgeKeep === undefined ? {} : { bridgePort: bridgeKeep }),
      };
      await api.storage.local.set({ settings, apiKeys, customKey: customKey ?? null });
      setStore({ settings, apiKeys, customKey: customKey ?? null });
      // Drop the previous host only when no saved key still uses it.
      const oldGrant = previous ? grantOfSettings(previous) : '';
      if (oldGrant && oldGrant !== info.permission && !grantInUse(oldGrant, store)) await api.permissions.remove({ origins: [oldGrant] }).catch(() => {});
    } catch (error) {
      // Re-read storage: the cached store may miss what this save already wrote or what the other panel wrote.
      const fresh = await loadStore().catch(() => store);
      if (!grantInUse(info.permission, fresh)) await api.permissions.remove({ origins: [info.permission] }).catch(() => {});
      throw error;
    }
    // The provider may have changed during the permission prompt: a key typed for the provider now shown is kept.
    if ($('provider').value === provider) $('key').value = '';
    updateKeyState();
    renderSummary();
    // The bridge takes no model: an empty one means "auto", so the model is not a missing setting there.
    const needsModel = !saved.model && provider !== 'bridge';
    $('connection').open = needsModel;
    status(needsModel ? 'Ключ сохранён, но модель не указана: укажи ID модели и нажми «Сохранить», иначе решить тест нельзя.' :
      authorized ? 'Подключено. Нажми «Решить все вопросы».' : 'Ключ и модель сохранены. Вернись в тест Coursera и открой панель значком расширения.', 'done');
  }, { stage: 'save' });
});
$('summary').addEventListener('click', () => { $('connection').open = true; });
$('connection').addEventListener('toggle', () => { $('summary').setAttribute('aria-expanded', String($('connection').open)); });
$('open-settings').addEventListener('click', () => {
  api.runtime.openOptionsPage().catch(() => status('Открой настройки расширения через менеджер дополнений браузера.'));
});
// Removes only the selected provider's key. Its host grant and the saved settings stay until the next save.
$('forget').addEventListener('click', () => run(async () => {
  stage = 'save';
  const provider = $('provider').value;
  const state = await loadStore();
  if (!storedKey(provider, formEndpoint(provider), state)) { setStore(state); updateKeyState(); status('Для этого провайдера ключа нет.'); return; }
  const apiKeys = { ...state.apiKeys };
  let customKey = state.customKey;
  if (provider === 'custom') customKey = null;
  else delete apiKeys[provider];
  await api.storage.local.set({ apiKeys, customKey });
  setStore({ ...state, apiKeys, customKey });
  $('key').value = '';
  updateKeyState();
  renderSummary();
  status(`Ключ ${PRESETS[provider].name} удалён.`);
}, { stage: 'save' }));
// Removes every key and the host grants that only those keys used.
$('forget-all').addEventListener('click', () => run(async () => {
  stage = 'save';
  const state = await loadStore();
  // Every preset host, the host of the saved settings and the custom host lose their grant; never-granted hosts are ignored.
  const grants = new Set([
    ...Object.entries(PRESETS).map(([id, preset]) => grantFor(id, preset.endpoint)),
    grantOfSettings(state.settings),
    grantFor('custom', state.customKey?.endpoint),
  ].filter(Boolean));
  await api.storage.local.set({ apiKeys: {}, customKey: null });
  for (const grant of grants) await api.permissions.remove({ origins: [grant] }).catch(() => {});
  setStore({ ...state, apiKeys: {}, customKey: null });
  $('key').value = '';
  updateKeyState();
  renderSummary();
  status('Все ключи удалены.');
}, { stage: 'save' }));
$('close').addEventListener('click', () => { cancellation?.abort(); command('close').catch((e) => status(e.message)); });
$('cancel').addEventListener('click', () => { cancellation?.abort(); });
$('inspect').addEventListener('click', () => run(async () => {
  stage = 'collect';
  $('stepper').hidden = true;
  status('Прокручиваю страницу и собираю все доступные вопросы…');
  const result = await command('collect');
  lastCollected = result;
  render(result);
  questionCount = result.questions.length;
  status(`Найдено вопросов: ${result.questions.length}. ${skippedLine(result.questions)} Сверь список с тестом.`);
}, { requiresPage: true, stage: 'collect' }));
$('solve').addEventListener('click', () => run(async () => {
  stage = 'settings';
  resetStepper();
  setStore(await loadStore());
  const settings = saved;
  const apiKey = settings ? storedKey(providerOf(settings), safeEndpointFor(settings)) : '';
  if (!settings || !apiKey) { $('connection').open = true; throw new Error('Сначала подключи ИИ в настройках.'); }
  // The bridge may run without a model (it sends "auto"); every other provider needs one.
  if (providerOf(settings) !== 'bridge' && !settings.model?.trim()) { $('connection').open = true; throw fail('no_model', 'Ключ сохранён. Укажи ID модели в «Подключение ИИ» и нажми «Сохранить».'); }
  const permission = permissionOf(providerOf(settings), endpointFor(settings));
  if (!await api.permissions.contains({ origins: [permission] })) throw new Error('Сохрани подключение заново, чтобы разрешить доступ к API.');
  activeKey = apiKey;
  questionCount = 0;
  const mask = await loadMask();
  // Fail closed: a corrupt masking list must not let the payload go out unmasked.
  if (maskBroken) throw fail('mask', MASK_BROKEN_MESSAGE);
  cancellation = new AbortController();
  const signal = cancellation.signal;
  controls();
  stage = 'collect';
  setStep('collect', 'active', 'собираю вопросы…');
  status('Прокручиваю страницу и собираю все доступные вопросы…');
  const result = await command('collect');
  lastCollected = result;
  render(result);
  questionCount = result.questions.length;
  const skippedCount = result.questions.filter((q) => q.needsImage).length;
  setStep('collect', 'done', `вопросов: ${questionCount}${skippedCount ? `, с картинками без описания: ${skippedCount}` : ''}`);
  stage = 'request';
  if (signal.aborted) throw fail('cancel', CANCELLED);
  // Questions with unreadable images never reach the provider; with nothing left there is no request at all.
  if (skippedCount === questionCount) throw fail('images', ALL_IMAGES_MESSAGE);
  // Same builder as the preview: the duplicate-option count comes from the payload the request is built from.
  const payload = buildPayload(settings, result.questions, mask);
  setStep('request', 'active', 'отправляю вопросы…');
  const answers = await requestAllAnswers(settings, apiKey, result.questions, {
    signal,
    mask,
    onProgress: ({ completed, total, batch, batches }) => {
      stopCountdown();
      setStep('request', 'active', `часть ${batch}/${batches}, ответов ${completed} из ${total}. Не меняй тест до завершения.`);
      status(`ИИ выбирает ответы: ${completed} из ${total}. Запрос ${batch} из ${batches}. Не меняй тест до завершения.`);
    },
    onRetry: (info) => {
      const { status: code, attempt, max, delayMs } = info;
      startCountdown({ ...info, bridge: providerOf(settings) === 'bridge' });
      status(`${retryLabel(code, providerOf(settings) === 'bridge')} (HTTP ${code}), повтор ${attempt}/${max} через ${Math.round(delayMs / 1000)} сек…`);
    }
  });
  stopCountdown();
  setStep('request', 'done', `ответы получены: ${answers.length}`);
  stage = 'context';
  if (signal.aborted) throw fail('cancel', CANCELLED);
  // Skipped questions go to apply as `options: []`; the page accepts that only for its own needsImage set.
  const applyAnswers = result.questions.map((q) => (q.needsImage ? { id: q.id, options: [] } : answers.find((a) => a.id === q.id)));
  // Revalidate the capability after the API request, before changing the page.
  await command('context');
  if (signal.aborted) throw fail('cancel', CANCELLED);
  stage = 'apply';
  setStep('apply', 'active', 'проверяю и отмечаю ответы…');
  status('Проверяю весь список и отмечаю ответы…');
  let applied;
  let recovered = false;
  let applyList = result;
  try {
    applied = await command('apply', result.questions, applyAnswers);
  } catch (error) {
    if (error.code !== QUESTIONS_CHANGED) throw error;
    // `unsettled` refers to the collect that preceded the failing apply.
    changeDiag = { ...error.pageDiag, unsettled: result.unsettled === true };
    // The list changed during the request: collect once more and move the answers by question text.
    // Any unclear match refuses here, before the page is touched. There is no second recovery.
    recovered = true;
    status('Страница изменилась во время запроса. Собираю вопросы заново…');
    setStep('apply', 'active', 'повторный сбор вопросов…');
    const fresh = await command('collect');
    if (signal.aborted) throw fail('cancel', CANCELLED);
    const { moved, why } = remapAnswersWhy(result.questions, fresh.questions, applyAnswers);
    if (!moved) {
      changeDiag = { ...changeDiag, unsettled: fresh.unsettled === true, remap: 'refused', remapWhy: why };
      throw new Error(QUESTIONS_CHANGED_MESSAGE);
    }
    render(fresh);
    questionCount = fresh.questions.length;
    applyList = fresh;
    lastCollected = fresh;
    // The page still checks the fresh list against this collect before any click.
    try {
      applied = await command('apply', fresh.questions, moved);
    } catch (second) {
      if (second.code === QUESTIONS_CHANGED) changeDiag = { ...(second.pageDiag ?? changeDiag), unsettled: fresh.unsettled === true, remap: 'moved' };
      throw second;
    }
  }
  setStep('apply', 'done', `отмечено: ${applied.count}`);
  const note = recovered ? 'Страница обновилась во время запроса — ответы перенесены по тексту вопросов. ' : '';
  // Shown only when true: the key order alone differed at transfer, and the canonical comparison let the apply through.
  const order = applied.keyOrderDiffered === true ? 'Порядок полей при передаче данных отличался; сравнение от него не зависит. ' : '';
  // Masking can make two options of one question read the same (their ids still differ); the answers use ids.
  const dup = payload.duplicated ? `Внимание: после маскировки у ${payload.duplicated} вопросов варианты стали одинаковыми; ИИ мог их не различить, проверь ответы. ` : '';
  // Text fields that already held other text are left as they were; the user's text is kept.
  const filled = applied.filled ? `Поля с уже введённым текстом не изменены: ${applied.filled}. ` : '';
  status(`${note}${order}${dup}${filled}Отмечены ответы на ${applied.count} вопросов: выбор ${applied.count - applied.text}, поля ввода ${applied.text}. ${skippedLine(applyList.questions)} Проверь перед отправкой.`, 'done');
}, { requiresPage: true, stage: 'settings' }));
// Privacy preview (0.5.7): the payload the request would send, as text. Nothing is sent; the page is not changed.
$('preview').addEventListener('click', () => run(async () => {
  stage = 'collect';
  const mask = await loadMask();
  if (maskBroken) throw fail('mask', MASK_BROKEN_MESSAGE);
  if (!lastCollected) {
    status('Прокручиваю страницу и собираю вопросы для предпросмотра…');
    lastCollected = await command('collect');
    render(lastCollected);
    questionCount = lastCollected.questions.length;
  }
  const payload = buildPayload(saved, lastCollected.questions, mask);
  $('preview-out').textContent = describePayload(payload, saved);
  $('preview-out').hidden = false;
  status(`Предпросмотр готов: список из последнего сбора, вопросов: ${lastCollected.questions.length}. Ничего не отправлено. ${skippedLine(lastCollected.questions)}`, 'done');
}, { requiresPage: true, stage: 'collect' }));
// Saves the masking list. Validation errors go to the status line only: they are not connection errors.
$('mask-save').addEventListener('click', async () => {
  let terms;
  try { terms = normalizeMaskTerms($('mask-terms').value); } catch (error) { status(error.message); return; }
  try {
    await api.storage.local.set({ maskTerms: terms, maskWords: $('mask-words').checked });
  } catch { status('Не удалось сохранить список: хранилище браузера недоступно.'); return; }
  maskBroken = false;
  $('mask-terms').value = terms.join('\n');
  status(terms.length ? `Список сохранён: терминов ${terms.length}. Замена выполняется только в копии для запроса.` : 'Список пуст: ФИО и номера не маскируются. Адреса e-mail маскируются всегда.', 'done');
});
controls();
(async () => {
  const standalone = window === window.top;
  $('quiz').hidden = standalone;
  $('close').hidden = standalone;
  stage = 'init';
  // Settings load from storage and never wait for the quiz-tab check: a failed check only locks the quiz actions.
  let problem = null;
  try {
    if (!api.storage.session) throw new Error('Обнови браузер: требуется поддержка storage.session.');
    setStore(await loadStore());
    // The last saved provider is shown first; a new install starts with Gemini as before.
    customDraft = saved && providerOf(saved) === 'custom' ? saved.endpoint : (store.customKey?.endpoint ?? '');
    $('bridge-port').value = String(saved?.bridgePort ?? BRIDGE_DEFAULT_PORT);
    renderProvider(saved ? providerOf(saved) : 'gemini');
    if (updateKeyState()) $('connection').open = standalone || (!saved?.model && providerOf(saved) !== 'bridge');
    const mask = await loadMask();
    $('mask-terms').value = mask.terms.join('\n');
    $('mask-words').checked = mask.words;
  } catch (error) { problem = error; }
  renderSummary();
  settingsReady = true;
  // Unlock the settings fields now, before the context check, so typing never waits on the service worker.
  controls();
  if (standalone) { $('connection').open = true; $('title').textContent = 'Настройки ИИ'; }
  if (!standalone) {
    try {
      if (!Number.isInteger(tabId) || !token) throw new Error('Открой панель значком расширения или нажми «Открыть настройки ключа».');
      await command('context');
      authorized = true;
    } catch (error) { problem ??= error; }
  }
  if (problem) {
    status(standalone ? 'Настройки не загрузились. Проверь ошибку ниже.' : 'Настройки доступны, но решение пока недоступно. Проверь ошибку ниже.');
    try { showError(problem); }
    finally { controls(); }
  } else if (maskBroken) {
    status(MASK_BROKEN_MESSAGE);
  } else {
    status(standalone ? 'Вставь API-ключ и нажми «Сохранить». Модель можно указать позже.' : 'Готово. Нажми «Решить все вопросы». Страница прокрутится для подгрузки вопросов.');
  }
  controls();
})();
