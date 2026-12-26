import json
import subprocess
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import public_https_monitor as monitor


def simulated_response(args, status, body, returncode=0):
    response = Path(args[args.index("--output") + 1])
    response.write_text(body, encoding="utf-8")
    return subprocess.CompletedProcess(args, returncode, status, "private-error")


class ProbeTests(unittest.TestCase):
    def test_requires_http_200_and_ok_json(self):
        cases = [
            ("200", '{"status":"ok"}', 0, None),
            ("200", '{"status":"unavailable"}', 0, "応答の status"),
            ("200", "private diagnostic", 0, "JSON応答"),
            ("301", '{"status":"ok"}', 0, "HTTP 301"),
            ("503", '{"status":"ok"}', 0, "HTTP 503"),
            ("000", "", 6, "HTTPS接続失敗"),
            ("000", "", 60, "HTTPS接続失敗"),
            ("000", "", 28, "タイムアウト"),
            ("200", "", 63, "応答サイズ"),
        ]
        for status, body, returncode, expected in cases:
            with self.subTest(status=status, returncode=returncode, expected=expected):
                with patch.object(monitor.subprocess, "run") as run:
                    run.side_effect = lambda args, **_: simulated_response(
                        args, status, body, returncode
                    )
                    problem = monitor.probe(monitor.PUBLIC_URL)
                args = run.call_args.args[0]
                self.assertEqual(args[:2], ["curl", "--disable"])
                self.assertIn("=https", args)
                self.assertNotIn("--location", args)
                if expected is None:
                    self.assertIsNone(problem)
                else:
                    self.assertIn(expected, problem)
                    self.assertNotIn("private", problem)

    def test_retries_only_until_a_healthy_response(self):
        with (
            patch.object(monitor, "probe", side_effect=["HTTP 503", None]) as probe,
            patch.object(monitor.time, "sleep") as sleep,
        ):
            self.assertIsNone(monitor.check_health(monitor.PUBLIC_URL))
        self.assertEqual(probe.call_count, 2)
        sleep.assert_called_once_with(30)


class MonitorTests(unittest.TestCase):
    def test_notifies_only_after_three_failures_and_on_recovery(self):
        # The local API is healthy while its public reverse proxy is unavailable.
        api_body = json.dumps({"status": "ok"})
        proxy_status = "503"
        comments = []

        def curl_run(args, **_kwargs):
            body = api_body if proxy_status == "200" else "redacted"
            return simulated_response(args, proxy_status, body)

        # Mimic the GitHub API's render of only recognized, trusted status comments.
        def github_api(endpoint, *args):
            if endpoint.endswith("/issues/26"):
                return "false"
            self.assertTrue(endpoint.endswith("/issues/26/comments"))
            if "--method" in args:
                comments.append(args[-1].removeprefix("body="))
                return ""
            return "\n".join(
                "down" if body.startswith(monitor.DOWN_MARKER) else "up"
                for body in comments
            )

        with (
            patch.dict(
                monitor.os.environ,
                {"GITHUB_REPOSITORY": "repo/project", "MONITOR_ISSUE": "26"},
            ),
            patch.object(monitor.subprocess, "run", side_effect=curl_run) as run,
            patch.object(monitor, "github_api", side_effect=github_api),
            patch.object(monitor.time, "sleep") as sleep,
            patch.object(monitor.sys, "stdout", new=Mock()),
            patch.object(monitor.sys, "stderr", new=Mock()),
        ):
            self.assertEqual(monitor.main(), 1)
            self.assertEqual(run.call_count, 3)
            self.assertEqual(sleep.call_count, 2)
            self.assertEqual(monitor.main(), 1)
            self.assertEqual(len(comments), 1)
            proxy_status = "200"
            self.assertEqual(monitor.main(), 0)
            self.assertEqual(monitor.main(), 0)
        self.assertEqual(len(comments), 2)
        self.assertTrue(comments[0].startswith(monitor.DOWN_MARKER))
        self.assertIn("HTTP 503", comments[0])
        self.assertTrue(comments[1].startswith(monitor.UP_MARKER))
        self.assertNotIn("redacted", "\n".join(comments))

    def test_rejects_invalid_issue_and_pull_request(self):
        with (
            patch.dict(
                monitor.os.environ,
                {"GITHUB_REPOSITORY": "repo/project", "MONITOR_ISSUE": "26/comments"},
            ),
            patch.object(monitor, "check_health") as check,
            patch.object(monitor, "github_api", return_value="true") as github,
            patch.object(monitor.sys, "stderr", new=Mock()),
        ):
            self.assertEqual(monitor.main(), 1)
            github.assert_not_called()
            with patch.dict(monitor.os.environ, {"MONITOR_ISSUE": "26"}):
                self.assertEqual(monitor.main(), 1)
            github.assert_called_once_with(
                "repos/repo/project/issues/26", "--jq", ".pull_request != null"
            )
            check.assert_not_called()


if __name__ == "__main__":
    unittest.main()
