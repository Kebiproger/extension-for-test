#!/usr/bin/env bash
# Fast-mode launcher for the local bridge: claude, codex and agy.
# The bridge prints a one-time token in this terminal; keep the terminal open while you study.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cat <<'HINT'
Локальный мост: токен появится ниже один раз. Скопируйте его.
В расширении выберите провайдер «Локальный мост (CLI)», вставьте токен в поле ключа.
Адрес моста: http://127.0.0.1:8765 (порт 8765). Не закрывайте это окно, пока решаете квиз.
Модели по умолчанию: claude haiku, codex gpt-6.1-sol, agy gemini-4-carbon-low.
Усилие по умолчанию: codex low, claude без флага (умолчание модели), agy - в id модели.
Смена: --claude-model / --codex-model / --agy-model <id> (default = модель CLI; усилие: default = без флага).
Усилие: --claude-effort / --codex-effort (low..max; для agy усилие в id модели). Подробно: bridge/README.md.
Параллельно: до 3 вызовов (по одному на каждый CLI; агентов одного CLI не запускаем вместе). Остальные ждут в очереди до 180 с.
Несколько вкладок с квизами: каждая вкладка шлёт свои запросы мосту; лишние ждут. Подробно: bridge/README.md.
HINT

exec python3 "$HERE/bridge.py" --cli claude,codex,agy "$@"
