# Запуск локального моста на Windows (PowerShell).
# Обычно проще двойной щелчок по bridge\start.bat. Этот файл делает то же самое:
#   powershell -ExecutionPolicy Bypass -File bridge\start.ps1
# Дополнительные флаги моста передаются как есть, например: start.ps1 --port 8766
# Требуются Python 3.10+ и хотя бы один залогиненный CLI (claude, codex или agy).
# Песочницы на Windows нет: CLI видят файлы пользователя. Запускайте только на своём ПК.

$ErrorActionPreference = 'Continue'
# Поиск программ идёт из профиля пользователя, а не из папки моста (нет подмены через cwd).
Set-Location -LiteralPath $env:USERPROFILE
$bridge = Join-Path $PSScriptRoot 'bridge.py'

function Find-Python {
    $cands = @(
        @{ Exe = 'py';     Args = @('-3') },
        @{ Exe = 'python'; Args = @() }
    )
    foreach ($c in $cands) {
        if (-not (Get-Command $c.Exe -ErrorAction SilentlyContinue)) { continue }
        & $c.Exe @($c.Args) -c 'import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)' *> $null
        if ($LASTEXITCODE -eq 0) { return $c }
    }
    return $null
}

$py = Find-Python
if (-not $py) {
    Write-Host 'Не найден Python 3.10 или новее.'
    Write-Host 'Установите его одной командой: winget install Python.Python.3.12'
    Write-Host 'или скачайте с https://www.python.org/downloads/ и отметьте галочку «Add python.exe to PATH».'
    Write-Host 'После установки откройте окно заново.'
    Read-Host 'Нажмите Enter для выхода'
    exit 1
}

$clis = @()
foreach ($name in 'claude', 'codex', 'agy') {
    if (Get-Command $name -ErrorAction SilentlyContinue) { $clis += $name }
}
if ($clis.Count -eq 0) {
    Write-Host 'CLI не найден в PATH. Установите хотя бы один и войдите в него в обычном окне терминала:'
    Write-Host '  claude: irm https://claude.ai/install.ps1 | iex   (PowerShell)'
    Write-Host '          или winget install Anthropic.ClaudeCode'
    Write-Host '          или npm install -g @anthropic-ai/claude-code   (нужен Node.js 22+)'
    Write-Host '          затем запустите claude и войдите по ссылке из браузера.'
    Write-Host '  codex:  нужен Node.js (node.exe в PATH), затем npm install -g @openai/codex'
    Write-Host '          затем запустите codex один раз и выберите Sign in with ChatGPT.'
    Write-Host '  agy:    установите Antigravity и войдите в его CLI (команду проверьте в документации Antigravity).'
    Write-Host 'После установки закройте окно и откройте заново, чтобы обновился PATH.'
    Read-Host 'Нажмите Enter для выхода'
    exit 1
}

Write-Host ''
Write-Host '===== РИСКИ ЗАПУСКА ====='
Write-Host '1. Песочницы на Windows нет: CLI (claude, codex, agy) запускаются без изоляции.'
Write-Host '2. CLI видят файлы вашей учётной записи и имеют доступ к сети.'
Write-Host '3. Текст квиза недоверенный: он может заставить CLI выполнить команды, прочитать и отправить файлы на этом ПК.'
Write-Host '4. Инструменты agy надёжно выключить нельзя.'
Write-Host '5. Не запускайте от имени администратора.'
Write-Host '6. Запускайте только на своём ПК и только для себя. Закройте окно, когда закончите.'
Write-Host '========================='
Write-Host ('Найденные CLI: ' + ($clis -join ', '))
Write-Host ''

if ($env:BRIDGE_ACCEPT_RISK -ne '1') {
    $ans = (Read-Host 'Продолжить? (y/N)').Trim()
    if ($ans -notin @('y', 'Y', 'д', 'Д')) {
        Write-Host 'Отменено. Мост не запущен.'
        Read-Host 'Нажмите Enter для выхода'
        exit 0
    }
}

Write-Host ''
Write-Host 'Локальный мост: токен появится ниже один раз. Скопируйте его.'
Write-Host 'В расширении выберите провайдер «Локальный мост (CLI)», вставьте токен в поле ключа.'
Write-Host 'Адрес моста: http://127.0.0.1:8765 (порт 8765). Не закрывайте это окно, пока решаете квиз.'
Write-Host ''

$cliList = $clis -join ','
& $py.Exe @($py.Args) $bridge --cli $cliList --i-understand-risk @args
$rc = $LASTEXITCODE
Write-Host ''
if ($rc -ne 0) { Write-Host ('Мост завершился с кодом ' + $rc + '. Текст ошибки выше.') }
Read-Host 'Нажмите Enter для выхода'
exit $rc
