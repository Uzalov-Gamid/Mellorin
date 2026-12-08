import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from dashboard import study


class StudyContinuationTest(unittest.TestCase):
    def test_exact_dated_heading_and_recorded_source(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(study, "VAULT", Path(temp)):
            name = "2027-01-02-lesson.md"
            path = Path(temp, name)
            heading = "Где остановились (вчера)"
            path.write_text(f"## {heading}\n\nРазобрать вторую часть.\n\n## Результат\nГотово.")
            self.assertEqual(study.continuation(name), {
                "resume": "Разобрать вторую часть.",
                "resumeSource": {"path": name, "heading": heading, "date": "2027-01-02"},
            })
            path.write_text("## Где остановились по другой задаче\nСделать ещё один шаг.\n")
            self.assertEqual(study.continuation(name), {"resume": ""})
            path.write_text("## Где остановились\n\n## Результат\nЗаписано.")
            self.assertEqual(study.continuation(name), {"resume": ""})
