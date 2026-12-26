"""Check the public API from outside the production host."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

PUBLIC_URL = "https://api.geek-poc.asari194617.com/healthz"
ATTEMPTS = 3
RETRY_SECONDS = 30
DOWN_MARKER = "<!-- public-https-monitor: down -->"
UP_MARKER = "<!-- public-https-monitor: up -->"

COMMENT_STATES = rf"""
.[] | select(.user.login == "github-actions[bot]" and .user.type == "Bot")
| .body | if startswith("{DOWN_MARKER}\n") then "down"
elif startswith("{UP_MARKER}\n") then "up"
else empty end
"""


def probe(url: str) -> str | None:
    """Return a safe error description, or None on HTTP 200 and status=ok."""
    with TemporaryDirectory() as directory:
        response = Path(directory) / "response"
        try:
            result = subprocess.run(
                [
                    "curl",
                    "--disable",  # Ignore user config, including insecure TLS options.
                    "--silent",
                    "--proto",
                    "=https",
                    "--connect-timeout",
                    "5",
                    "--max-time",
                    "10",
                    "--max-filesize",
                    "4096",
                    "--header",
                    "Accept: application/json",
                    "--output",
                    str(response),
                    "--write-out",
                    "%{http_code}",
                    "--",
                    url,
                ],
                capture_output=True,
                text=True,
                check=False,
                timeout=15,
            )
        except subprocess.TimeoutExpired:
            return "タイムアウト"

        if result.returncode == 28:
            return "タイムアウト"
        if result.returncode == 63:
            return "応答サイズが上限を超過"
        if result.returncode:
            return f"HTTPS接続失敗（curl {result.returncode}）"
        if result.stdout != "200":
            status = result.stdout
            if re.fullmatch(r"[1-5][0-9]{2}", status):
                return f"HTTP {status}"
            return "HTTPステータスの取得に失敗"

        try:
            body = json.loads(response.read_bytes())
        except (ValueError, OSError):
            return "JSON応答を読み取れません"
        if not isinstance(body, dict) or body.get("status") != "ok":
            return "応答の status が ok ではありません"
        return None


def check_health(url: str) -> str | None:
    for attempt in range(ATTEMPTS):
        problem = probe(url)
        if problem is None:
            return None
        if attempt < ATTEMPTS - 1:
            time.sleep(RETRY_SECONDS)
    return problem


def github_api(endpoint: str, *args: str) -> str:
    return subprocess.run(
        ["gh", "api", endpoint, *args],
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    ).stdout


def report_transition(endpoint: str, problem: str | None) -> None:
    states = github_api(endpoint, "--paginate", "--jq", COMMENT_STATES).splitlines()
    was_down = bool(states and states[-1] == "down")
    if problem is not None and not was_down:
        body = (
            f"{DOWN_MARKER}\n公開HTTPSの障害を検出しました。"
            f"\n\n{PUBLIC_URL} への接続確認に {ATTEMPTS} 回連続で失敗しました。"
            f"最後の結果は {problem} です。"
        )
    elif problem is None and was_down:
        body = (
            f"{UP_MARKER}\n公開HTTPSの復旧を確認しました。"
            f"\n\n{PUBLIC_URL} が HTTP 200 と正常な状態を返しました。"
        )
    else:
        return
    github_api(endpoint, "--method", "POST", "--raw-field", f"body={body}")


def main() -> int:
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    issue = os.environ.get("MONITOR_ISSUE", "")
    if not re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+", repository) or not re.fullmatch(
        r"[1-9][0-9]*", issue
    ):
        print("監視用のリポジトリまたはIssue番号を確認してください。", file=sys.stderr)
        return 1

    issue_endpoint = f"repos/{repository}/issues/{issue}"
    try:
        # GitHub's issue endpoint also accepts PR numbers.
        if github_api(issue_endpoint, "--jq", ".pull_request != null").strip() != "false":
            print("監視先にはIssue番号を指定してください。", file=sys.stderr)
            return 1

        problem = check_health(PUBLIC_URL)
        report_transition(f"{issue_endpoint}/comments", problem)
    except (OSError, subprocess.SubprocessError):
        print("監視の実行またはIssueへの記録に失敗しました。", file=sys.stderr)
        return 1

    if problem is not None:
        print(f"公開HTTPSの連続失敗（{problem}）。", file=sys.stderr)
        return 1
    print("公開HTTPSの正常応答を確認しました。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
