@echo off
setlocal
set "RC=0"
set "OLDCP="
for /f "tokens=2 delims=:." %%a in ('chcp') do set "OLDCP=%%a"
set "OLDCP=%OLDCP: =%"
chcp 65001 >nul
set "BRIDGE_DIR=%~dp0"

rem Двойной щелчок или запуск из cmd. Нужен Python 3.10+ и хотя бы один залогиненный CLI.
rem Дополнительные флаги моста передаются как есть, например: start.bat --port 8766
rem Поиск программ идёт из профиля пользователя, а не из папки моста (нет подмены через cwd).
cd /d "%USERPROFILE%"

set "PY="
py -3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>&1 && set "PY=py -3"
if defined PY goto :py_ok
python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>&1 && set "PY=python"
if defined PY goto :py_ok

echo Не найден Python 3.10 или новее.
echo Установите его одной командой: winget install Python.Python.3.12
echo или скачайте с https://www.python.org/downloads/ и отметьте галочку «Add python.exe to PATH».
echo После установки откройте это окно заново.
set "RC=1"
goto :finish

:py_ok
set "CLIS="
where claude >nul 2>&1 && call :add_cli claude
where codex >nul 2>&1 && call :add_cli codex
where agy >nul 2>&1 && call :add_cli agy
if defined CLIS goto :cli_ok

echo CLI не найден в PATH. Установите хотя бы один и войдите в него в обычном окне терминала:
echo   claude: irm https://claude.ai/install.ps1 ^| iex   (PowerShell)
echo           или winget install Anthropic.ClaudeCode
echo           или npm install -g @anthropic-ai/claude-code   (нужен Node.js 22+)
echo           затем запустите claude и войдите по ссылке из браузера.
echo   codex:  нужен Node.js (node.exe в PATH), затем npm install -g @openai/codex
echo           затем запустите codex один раз и выберите Sign in with ChatGPT.
echo   agy:    установите Antigravity и войдите в его CLI (команду проверьте в документации Antigravity).
echo После установки закройте это окно и откройте заново, чтобы обновился PATH.
set "RC=1"
goto :finish

:cli_ok
echo.
echo ===== РИСКИ ЗАПУСКА =====
echo 1. Песочницы на Windows нет: CLI (claude, codex, agy) запускаются без изоляции.
echo 2. CLI видят файлы вашей учётной записи и имеют доступ к сети.
echo 3. Текст квиза недоверенный: он может заставить CLI выполнить команды, прочитать и отправить файлы на этом ПК.
echo 4. Инструменты agy надёжно выключить нельзя.
echo 5. Не запускайте от имени администратора.
echo 6. Запускайте только на своём ПК и только для себя. Закройте окно, когда закончите.
echo =========================
echo Найденные CLI: %CLIS%
echo.
if "%BRIDGE_ACCEPT_RISK%"=="1" goto :risk_ok
set "ANS="
set /p "ANS=Продолжить? (y/N): "
set "ANS=%ANS:"=%"
if "%ANS%"=="y" goto :risk_ok
if "%ANS%"=="Y" goto :risk_ok
if "%ANS%"=="д" goto :risk_ok
if "%ANS%"=="Д" goto :risk_ok
echo Отменено. Мост не запущен.
goto :finish

:risk_ok
echo.
echo Локальный мост: токен появится ниже один раз. Скопируйте его.
echo В расширении выберите провайдер «Локальный мост (CLI)», вставьте токен в поле ключа.
echo Адрес моста: http://127.0.0.1:8765 (порт 8765). Не закрывайте это окно, пока решаете квиз.
echo.

%PY% "%BRIDGE_DIR%bridge.py" --cli %CLIS% --i-understand-risk %*
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" echo Мост завершился с кодом %RC%. Текст ошибки выше.
goto :finish

:finish
pause
if defined OLDCP chcp %OLDCP% >nul
exit /b %RC%

:add_cli
if defined CLIS goto :add_more
set "CLIS=%~1"
exit /b 0

:add_more
set "CLIS=%CLIS%,%~1"
exit /b 0
