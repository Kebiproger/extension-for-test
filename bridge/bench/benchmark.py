#!/usr/bin/env python3
"""MANUAL benchmark tool for the bridge: calls REAL CLI models (costs subscription quota).

It is not a test and is not run by any test suite. One run = one bridge instance on a free loopback
port, one HTTP batch of the questions in questions.json (built by the extension's own buildPayload),
then the reply is scored by the extension's own parseAnswers against the expected answers.

Usage (from the repository root):
  python3 bridge/bench/benchmark.py --cli agy --agy-model gemini-4-neon-medium --port 8770 --out <dir>
Writes <dir>/<label>.json (no token inside). Prints a one-line summary.
The bridge token is read from the bridge's stdout into a variable and is never printed or saved.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import signal
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
BRIDGE = os.path.join(os.path.dirname(HERE), "bridge.py")
QUESTIONS = os.path.join(HERE, "questions.json")
TOKEN_MARK = "Токен (покажется один раз"


def run_node(script: str, stdin_text: str, args: list[str]) -> str:
    proc = subprocess.run(["node", os.path.join(HERE, script), *args], input=stdin_text,
                          capture_output=True, text=True, timeout=60, check=False)
    if proc.returncode != 0:
        raise SystemExit(f"{script} failed (exit {proc.returncode})")
    return proc.stdout


def read_token(proc: subprocess.Popen, deadline: float) -> str:
    """Read the bridge stdout until the token line (the line after the token banner)."""
    assert proc.stdout is not None
    seen_mark = False
    while time.monotonic() < deadline:
        line = proc.stdout.readline()
        if not line:
            break
        text = line.rstrip("\n")
        if seen_mark and text:
            return text
        if TOKEN_MARK in text:
            seen_mark = True
    raise SystemExit("bridge did not print a token (see the stderr log)")


def stop_bridge(proc: subprocess.Popen) -> bool:
    proc.send_signal(signal.SIGINT)
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)
    return proc.poll() is not None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cli", default="agy", choices=("agy", "claude", "codex"))
    ap.add_argument("--agy-model", help="agy model id (effort is inside the id)")
    ap.add_argument("--port", type=int, required=True, help="free loopback port (8770+ suggested)")
    ap.add_argument("--out", required=True, help="directory for the result JSON (outside the repo)")
    ap.add_argument("--label", help="result file name without extension (default: model id + run)")
    ap.add_argument("--timeout", type=float, default=200.0, help="HTTP timeout for the batch, seconds")
    args = ap.parse_args()
    if args.cli != "agy" or not args.agy_model:
        raise SystemExit("this tool benchmarks agy only: use --cli agy --agy-model <id>")

    if not os.path.isfile(QUESTIONS):
        print("Файл bridge/bench/questions.json не найден. Он не входит в репозиторий (в .gitignore), "
              "создайте его локально. Формат: JSON-список объектов с полями id, text, multiple (true/false), "
              "options (список {id, text}; для текстового вопроса пустой), expected (для kind \"text\" - строка; "
              "для выбора - список id верных вариантов) и необязательным kind (\"text\"; без kind вопрос считается выбором). "
              "Пример из одного синтетического вопроса: "
              '[{"id": "q1", "kind": "text", "text": "Сколько будет 2+2?", "multiple": false, "options": [], "expected": "4"}]',
              file=sys.stderr)
        return 2
    os.makedirs(args.out, exist_ok=True)
    label = args.label or f"{args.agy_model}-{time.strftime('%Y%m%d-%H%M%S')}"
    questions = json.load(open(QUESTIONS, encoding="utf-8"))
    request = json.loads(run_node("build_request.mjs", "", [QUESTIONS]))
    body = json.dumps({
        "model": "agy", "stream": False,
        "messages": [{"role": "system", "content": request["system"]},
                     {"role": "user", "content": request["user"]}],
    }, ensure_ascii=False).encode("utf-8")

    stderr_path = os.path.join(args.out, f"{label}.bridge-stderr.log")
    with open(stderr_path, "w", encoding="utf-8") as err:
        proc = subprocess.Popen(
            [sys.executable, BRIDGE, "--cli", "agy", "--port", str(args.port), "--agy-model", args.agy_model],
            stdout=subprocess.PIPE, stderr=err, text=True, bufsize=1,
        )
        result: dict = {"label": label, "model": args.agy_model, "port": args.port}
        try:
            token = read_token(proc, time.monotonic() + 60)
            headers = {
                "Content-Type": "application/json",
                "Authorization": f"Bearer {token}",
                "Origin": "chrome-extension://bench",
            }
            started = time.monotonic()
            conn = http.client.HTTPConnection("127.0.0.1", args.port, timeout=args.timeout)
            conn.request("POST", "/v1/chat/completions", body=body, headers=headers)
            resp = conn.getresponse()
            raw = resp.read().decode("utf-8", "replace")
            result["http_status"] = resp.status
            result["elapsed_s"] = round(time.monotonic() - started, 2)
            conn.close()
            del token, headers  # the token is not kept any longer than the request
            if resp.status == 200:
                content = json.loads(raw)["choices"][0]["message"]["content"]
                result["raw_reply"] = content
                scored = json.loads(run_node("score.mjs", json.dumps(
                    {"content": content, "questions": questions}, ensure_ascii=False), []))
                result.update({"parsed": scored["parsed"], "error": scored["error"],
                               "score": scored["score"], "results": scored["results"]})
            else:
                try:
                    err_type = json.loads(raw).get("error", {}).get("type", "unknown")
                except (ValueError, AttributeError):
                    err_type = "unknown"
                result.update({"error": f"http {resp.status} {err_type}", "score": 0, "results": []})
        except (OSError, http.client.HTTPException, ValueError) as exc:
            result.update({"error": f"client {type(exc).__name__}", "score": 0, "results": []})
        finally:
            stopped = stop_bridge(proc)
            result["bridge_stopped"] = stopped

    out_path = os.path.join(args.out, f"{label}.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
    print(f"{label}: http={result.get('http_status')} elapsed={result.get('elapsed_s')}s "
          f"score={result.get('score')}/{len(questions)} error={result.get('error')} "
          f"bridge_stopped={result['bridge_stopped']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
