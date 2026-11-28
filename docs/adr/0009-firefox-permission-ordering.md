# 0009. Firefox: порядок запроса доступа и статическая проверка сборки

- Status: Accepted (статическая проверка; в Firefox не запускали)
- Date: 2026-11-25
- Supersedes: нет. Дополняет ADR 0001 (сборка Firefox) и ADR 0006 (optional-разрешение loopback).

## Context
Владелец спросил, работает ли расширение в Firefox. Сборку `dist/firefox` до 0.7.2 не запускали в Firefox. Известная особенность: `permissions.request` должен вызываться из обработчика пользовательского действия, и ожидание промисов до вызова может потерять жест. В Chrome такой вызов проходит.

## Decision
1. Порядок в обработчике сохранения (`app.js`, submit). Сначала синхронные проверки: ключ введён или уже есть в кэше `store`, порт или адрес валидны, ключ в одну строку. Затем `permissions.request`. Только после него идут `await` (таймаут, перечитывание `storage.local`, запись, откат). Инвариант записан комментарием в коде. Логика не менялась: в 0.7.1 `permissions.request` уже был первым асинхронным шагом, а `run()` вызывает задачу синхронно.
2. Откат нового хоста при любой ошибке после выданного доступа и правило «ключ не уходит на чужой хост» не меняются.
3. Манифест Firefox проверен статически по `scripts/build.py`: `browser_specific_settings.gecko` (id, `strict_min_version` 115.0), `background.scripts` (`page.js` до `background.js`), `optional_permissions` (`https://*/*`, `http://127.0.0.1/*`), `web_accessible_resources` с `matches`, CSP `script-src 'self'`, `permissions` (`activeTab`, `scripting`, `storage`). Дефектов не найдено, поэтому манифест не менялся.
4. API для Firefox 115: `storage.session` (115), `scripting.executeScript` с `func` и `args`, промисы `browser.*`, `action`, `runtime.getURL`, `crypto.randomUUID`, lookbehind в регулярных выражениях, `Object.hasOwn`, `Array.prototype.at`, `replaceChildren`. Поиск по исходникам не нашёл API новее 115 (`Promise.withResolvers`, `Object.groupBy`, итераторные помощники, флаг `v` в RegExp).
5. Мост: `Origin` из Firefox имеет вид `moz-extension://<uuid>`. Мост принимает этот префикс, если не задан `--extension-origin`. С `--extension-origin chrome-extension://…` Firefox получит 403. Это описано в README. Код моста не менялся.

## Consequences
- Не подтверждено без Firefox: показ запроса доступа из iframe расширения; сохранение состояния песочницы content script между вызовами `executeScript` (переключение панели через `__quizAiPanel`); запись через нативный сеттер в песочнице и реакция React; `tabs.get` и `tab.url` при activeTab; отображение closed shadow root; `web-ext lint` (инструмента в окружении не было).
- Запасной путь уже есть: если браузер не разрешил запрос из панели, появляется ошибка с кнопкой «Открыть настройки ключа» (страница настроек в отдельной вкладке).
- Временная установка Firefox не сохраняет дополнение и данные после перезапуска (ADR 0003, README).

## Rollback
Комментарий в `app.js` и документация; поведения нет.
