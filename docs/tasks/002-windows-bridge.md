# 002. Мост под нативный Windows (claude, codex, agy)
- ID: 002, Статус: in-progress (ожидает ручной проверки владельцем на Windows), Дата: 2026-11-28

## Запрос дословно
> Надо интеграцию под Windows сделать чтобы Claude,Codex,Antigravity использовать

## Понимание
Локальный мост `bridge/bridge.py` сейчас работает только на Linux: использует bwrap, pidfd, /proc, `os.open` с `dir_fd` и `O_NOFOLLOW`, `select.poll`, `killpg`, `os.getuid`, пробу `/bin/sh`.

Нужен нативный запуск на Windows 10+ (обычный Python для Windows, CLI claude/codex/agy установлены в Windows), чтобы владелец мог раздать мост друзьям и одногруппникам.

Решения владельца:
- нативно, не WSL;
- для друзей: двойной щелчок по `start.bat`, инструкция на русском, риски указаны прямо;
- на Windows claude и codex запускаются без песочницы (как agy на Linux), только с флагом `--i-understand-risk`;
- Linux-поведение не меняется: весь новый код под `IS_WINDOWS = os.name == "nt"`;
- расширение не меняется, кроме, возможно, текста подсказки моста.

## Критерии приёмки
- [x] 1. Linux: `bash bridge/start.sh` работает как раньше; харнесс с `--fake-cli` проходит; `pyright bridge/bridge.py` даёт 0 ошибок. (Проверено на Linux: фейковый CLI 9/9, bwrap 2/2, pyright 0.)
- [x] 2. `pyright --pythonplatform Windows bridge/bridge.py` даёт 0 ошибок; `python3 -m py_compile bridge/bridge.py` проходит. (Проверено на Linux.)
- [ ] 3. Windows: без `--i-understand-risk` мост отказывается стартовать с понятным русским текстом; `--isolate bwrap` на Windows даёт понятную ошибку. ждёт проверки на Windows (логика проверена с принудительным `IS_WINDOWS`).
- [ ] 4. Windows: `start.bat` находит Python 3.10+ (сначала `py -3`, затем `python`) и установленные CLI (через `where`), печатает токен, `GET /health` отвечает 200. ждёт проверки на Windows.
- [ ] 5. Windows: зависший CLI убивается по таймауту вместе с дочерними процессами (Job Object, запасной путь `taskkill /T /F`). ждёт проверки на Windows.
- [x] 6. Windows: `.cmd`/`.bat`-шим с опасным символом (`% ^ & | < > " !` или перевод строки) в аргументе отклоняется до запуска (категория `setup`). (Проверено логикой с принудительным `IS_WINDOWS`; не запускалось на Windows.)
- [ ] 7. Windows: расширение получает ответ хотя бы от одного CLI через мост. ждёт проверки на Windows.
- [x] 8. README (`bridge/README.md` и корневой `README.md`): раздел Windows с установкой Python и CLI, входом в CLI, загрузкой расширения, токеном и блоком «Риски». (Текст написан и проверен на полноту по чеклисту; вычитка владельцем.)

## Тесты (пишет пользователь)
Статус: todo (пользователь ещё не написал тесты).
Автоматические тесты покрывают пункты 5, 6 и разбор окружения. Пункты 3, 4, 7, 8 проверяются вручную на Windows (агенты не имеют Windows-машины). Пункты 1 и 2 проверяются командами из критериев.

Предложенные кейсы (Name | Input | Expected):

| Name | Input | Expected |
|---|---|---|
| test_cmd_shim_rejects_metachar | exe=claude.cmd, аргумент `"a&b"` | `AdapterError("setup")`, процесс не запущен |
| test_cmd_shim_accepts_plain_args | exe=claude.cmd, аргументы `-p --output-format json` | argv начинается с `cmd.exe /d /s /c` |
| test_windows_env_allowlist | os.environ с SYSTEMROOT, USERPROFILE, ANTHROPIC_API_KEY=sk-test | SYSTEMROOT есть, ANTHROPIC_API_KEY нет, TEMP/TMP указывают на временную папку вызова |
| test_windows_requires_risk_flag | `main(["--cli","claude"])` при IS_WINDOWS=True | код возврата 2, текст про `--i-understand-risk` |
| test_job_object_kills_tree | фейковый CLI порождает дочерний процесс и спит, timeout 2 с | оба процесса завершены, timed_out=True |
| test_reparse_point_refused | `read_rel` на симлинк/junction в `work/` | `FsRefused` |
| test_linux_unchanged | фейковый CLI-харнесс на Linux | те же результаты, что до изменений |

Дополнительные предложенные кейсы (ревьюер и инженер, Name | Input | Expected):

| Name | Input | Expected |
|---|---|---|
| test_codex_shim_runs_node_codexjs | shim-каталог с node_modules/@openai/codex/bin/codex.js, which(node)=C:\nodejs\node.exe | argv начинается [node.exe, codex.js]; `-c model_reasoning_effort="low"` одним элементом; без cmd.exe |
| test_codex_unresolved_skipped | только codex.cmd без codex.js, claude.exe есть | предупреждение «пропущен», адаптеры == [claude] |
| test_no_adapter_left_exit2 | ни один CLI не найден (Windows) | SystemExit 2, русский текст |
| test_shim_path_spaces_parens_accepted | C:\Program Files (x86)\npm\claude.cmd | адаптер создан; строка запуска начинается с cmd.exe из SYSTEMROOT |
| test_shim_path_ampersand_refused_at_startup | C:\A&B\claude.cmd | адаптер None, предупреждение называет «&», процесс не запускается |
| test_cmd_uses_systemroot_not_comspec | SYSTEMROOT=D:\Win, COMSPEC=X | первый токен D:\Win\System32\cmd.exe |
| test_elevated_refused | IsUserAnAdmin = 1 | текст про администратора, код 2 |
| test_reuse_address_off_windows | IS_WINDOWS=True при импорте | BridgeServer.allow_reuse_address is False |
| test_make_writable_skips_junction | дерево с junction | режим цели junction не меняется |
| test_planted_binary_in_cwd_refused | which() возвращает .\claude.exe | CLI пропущен |
| test_cmd_shim_empty_last_arg | args [..., "--tools", ""] как последний аргумент | строка заканчивается `""` и закрывающей кавычкой обёртки |

Замечание к кейсу test_cmd_shim_accepts_plain_args (карточка выше): launch-функция возвращает одну строку командной строки, а не список. Проверять нужно префикс строки (`"...cmd.exe" /d /s /c ""`), а не список элементов.

Предлагаемый файл тестов: `bridge/tests/test_windows_platform.py`.

Test edits by agents allowed: no.

## Вне рамок
- Вариант через WSL.
- Песочница на Windows (AppContainer, Windows Sandbox).
- Изменения расширения, кроме текста подсказки.
- GitHub Actions `windows-latest` (опционально, позже).
- macOS.

## Затронутые области и риски
Затронутые области:
- `bridge/bridge.py`: процессы, файловые помощники, изоляция, окружение, сокеты, запуск CLI;
- новые файлы `bridge/start.bat`, `bridge/start.ps1`;
- `bridge/README.md`, `README.md`.

Риски:
- CLI без песочницы видят файлы пользователя и сеть (риск принят владельцем);
- инъекция через cmd.exe для `.cmd`-шимов;
- `codex --sandbox read-only` на Windows может работать иначе;
- кодировка консоли (нужен UTF-8);
- реальных вызовов CLI на Windows агенты не делают.

## Вопросы и ответы
- Q: WSL или нативно? A: нативно.
- Q: Для кого? A: для друзей и одногруппников.
- Q: Изоляция claude/codex на Windows? A: без изоляции, только с флагом `--i-understand-risk`.
- Одобрено владельцем 2026-11-28 («go»).

## Ссылки
- Branch: main (git init 2026-11-28, коммитов нет).
- Commits: -.
- ADR: 0012 `docs/adr/0012-native-windows-no-sandbox.md`.
- Journal: `docs/JOURNAL.md`, запись 2026-11-28 (022).
