"""The local Balance in an existing overview can refresh independently of TickTick."""
from contextlib import redirect_stdout
from datetime import date
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from io import StringIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


JERY = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(JERY))
loader = SourceFileLoader("finance_refresh", str(JERY / "refresh-dashboard.command"))
dashboard = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(dashboard)

TODAY = date(2030, 4, 5)
OLD = '<section class="dash-card shade-finance"><h3>Balance</h3><p>old</p></section>'
BEFORE = '# Schedule\r\n\r\n## Overview\r\n\r\n<div><section>Other data</section>'
AFTER = '</div>\r\n\r\n## Another heading\r\n\r\n' + OLD + '\r\n'
REGISTRY = """| Наличными | 600 ₽ |
| На карте | 400 ₽ |
| Накоплено | 90 ₽ |

План — ≈ 300 ₽/мес.

| Test & Ride | 200 ₽ | 08.04.2030 | — | — | — |
"""


class FinanceWidgetTests(unittest.TestCase):
    def setUp(self):
        vault = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.root = vault / "JERY"
        self.root.mkdir()
        (vault / "Me").mkdir()
        self.registry = vault / "Me/subscriptions.md"
        self.registry.write_text(REGISTRY)
        self.snapshot = self.root / "dashboard-week.md"
        self.snapshot.write_bytes((BEFORE + OLD + AFTER).encode())
        self.enterContext(patch.object(dashboard, "ROOT", self.root))

    def test_command_updates_only_balance_without_ticktick(self):
        output = StringIO()
        with patch.object(sys, "argv", ["refresh-dashboard.command", "finance"]), \
                patch.object(dashboard, "read_cli", side_effect=AssertionError), redirect_stdout(output):
            dashboard.run()
        self.assertIn('"updated": true', output.getvalue())
        card = self.snapshot.read_bytes().decode().removeprefix(BEFORE).removesuffix(AFTER)
        self.assertEqual(self.snapshot.read_bytes(), (BEFORE + card + AFTER).encode())
        self.assertIn('1 000 ₽', card)
        self.assertIn('≈ 700 ₽', card)
        self.assertIn('Savings</dt><dd>90 ₽', card)
        self.assertIn('Test &amp; Ride', dashboard.finance_card(REGISTRY, TODAY))
        expected = dashboard.finance_card(REGISTRY, dashboard.datetime.now(dashboard.MOSCOW).date())
        self.assertEqual(card, expected)
        before = self.snapshot.stat().st_ino
        self.assertFalse(dashboard.write_dashboard(dashboard.datetime.now(dashboard.MOSCOW).date()))
        self.assertEqual(self.snapshot.stat().st_ino, before)

    def test_failed_external_refresh_keeps_failure_and_updates_local_card(self):
        with patch.object(sys, "argv", ["refresh-dashboard.command"]), \
                patch.object(dashboard, "report", side_effect=subprocess.TimeoutExpired("ticktick", 1)), \
                self.assertRaises(subprocess.TimeoutExpired):
            dashboard.run()
        self.assertIn(b'1 000', self.snapshot.read_bytes())
        self.assertTrue(self.snapshot.read_bytes().endswith(AFTER.encode()))

    def test_slow_full_refresh_commits_latest_registry_with_new_remote_sections(self):
        stale_report = BEFORE + dashboard.finance_card(REGISTRY, TODAY) + AFTER.replace('Another heading', 'New section')
        self.registry.write_text(REGISTRY.replace('600 ₽', '800 ₽'))
        dashboard.write_dashboard(TODAY)
        dashboard.write_dashboard(TODAY, stale_report)
        final = self.snapshot.read_bytes().decode()
        self.assertEqual(final, BEFORE + dashboard.finance_card(self.registry.read_text(), TODAY)
                         + AFTER.replace('Another heading', 'New section'))
        self.assertIn('1 200 ₽', final)

    def test_offline_refresh_preserves_absent_or_unrecognized_snapshot(self):
        self.snapshot.unlink()
        self.assertFalse(dashboard.write_dashboard(TODAY))
        self.assertFalse(self.snapshot.exists())
        for data in ('## Other heading\n' + OLD, BEFORE + 'custom text' + AFTER,
                     BEFORE + '<section class="dash-card shade-finance"><h3>Balance</h3><section>next</section>' + AFTER):
            self.snapshot.write_bytes(data.encode())
            self.assertFalse(dashboard.write_dashboard(TODAY))
            self.assertEqual(self.snapshot.read_bytes(), data.encode())

    def test_past_and_mistyped_dates_do_not_hide_next_payment(self):
        registry = REGISTRY + '| Prior | 5 ₽ | 03.04.2030 | — | — | — |\n| Check | 2 ₽ | 31.04.2030 | — | — | — |'
        widget = dashboard.finance_card(registry, TODAY)
        self.assertIn('Payment due 08.04.2030', widget)
        self.assertIn('Upcoming billing dates need checking.', widget)
