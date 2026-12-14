"""Read failures must neither reset completed history nor repeat a mutation."""
from datetime import date
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import Mock, patch

JERY = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(JERY))
loader = SourceFileLoader("dashboard_refresh_retry", str(JERY / "refresh-dashboard.command"))
dashboard = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(dashboard)


class DashboardRefreshRetry(unittest.TestCase):
    def setUp(self):
        self.run_cli = self.enterContext(patch.object(dashboard.subprocess, "run"))
        self.sleep = self.enterContext(patch.object(dashboard, "sleep"))
        self.timeout = subprocess.TimeoutExpired("ticktick", 45)
        self.success = subprocess.CompletedProcess(["ticktick"], 0, stdout="[]")

    def test_history_read_recovers_after_transient_failure(self):
        for error in (self.timeout, subprocess.CompletedProcess([], 1, stderr="network error"),
                      subprocess.CompletedProcess([], 0, stdout="{")):
            with self.subTest(error=error):
                self.run_cli.side_effect = [error, self.success]
                self.assertEqual(dashboard.completed_period("a", "from", "to", None), ([], False))

    def test_fallback_is_distinct_from_an_empty_response(self):
        self.run_cli.side_effect = self.timeout
        old = [{"id": "a", "projectId": "p", "title": "Training"}]
        for rows in (old, []):
            self.assertEqual(dashboard.completed_period("p", "from", "to", rows), (rows, True))
        with self.assertRaises(subprocess.TimeoutExpired):
            dashboard.completed_period("p", "from", "to", None)

    def test_cache_scope_and_shape(self):
        path = Mock()
        today = date(2030, 3, 5)
        path.read_text.return_value = json.dumps({"schema": 2, "day": today.isoformat(),
                                                  "periods": {"p|from|to": [], "bad": [{}]}})
        self.assertEqual(dashboard.cached_periods(path, today), {"p|from|to": []})
        self.assertEqual(dashboard.cached_periods(path, date(2030, 3, 6)), {})

    def test_mutations_optional_reads_and_rejected_requests_are_not_replayed(self):
        for args in (("task", "create"), ("task", "complete"), ("task", "update", "id"),
                     ("task", "delete"), ("project", "column", "create"), ("task", "comment", "add")):
            self.run_cli.reset_mock()
            self.run_cli.side_effect = self.timeout
            with self.assertRaises(subprocess.TimeoutExpired):
                dashboard.read_cli(*args)
            self.run_cli.assert_called_once()
        with self.assertRaises(subprocess.TimeoutExpired):
            dashboard.read_cli("project", "list", optional=True)
        self.run_cli.side_effect = [subprocess.CompletedProcess([], 1, stderr="HTTP 401")]
        with self.assertRaises(subprocess.CalledProcessError):
            dashboard.read_cli("project", "data", "id")
        self.sleep.assert_not_called()

    def test_history_does_not_hide_rejected_authorization(self):
        self.run_cli.side_effect = [subprocess.CompletedProcess([], 1, stderr="HTTP 403")]
        with self.assertRaises(subprocess.CalledProcessError):
            dashboard.completed_period("p", "from", "to", [])
        self.run_cli.assert_called_once()

    def test_rate_limit_has_one_delayed_retry(self):
        self.run_cli.side_effect = [subprocess.CompletedProcess([], 1, stderr="429"), self.success]
        self.assertEqual(dashboard.read_cli("task", "filter"), [])
        self.sleep.assert_called_once_with(60)
