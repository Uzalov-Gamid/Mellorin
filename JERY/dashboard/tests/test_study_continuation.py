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

    def test_sql_assignment_tracks_open_exercise_not_a_fixed_number(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(study, "VAULT", Path(temp)):
            name = "2027-01-03-database.md"
            path = Path(temp, name)
            def exercise(section, opened, front=""):
                path.write_text(front + "# Session\n\n## Где остановились\n\n" + section)
                return study.sql_continuation(name, set(opened))
            result = exercise("1. Notes about ex03 before ex04.\n2. **ex06** — finish the query.", ["04","06"])
            self.assertEqual(result[0], "06")
            self.assertEqual(result[1]["resumeSource"]["path"], name)
            self.assertEqual(len(result[1]["resumeSource"]["contentHash"]), 64)
            self.assertIsNone(exercise("- **ex06** — finish the query.", ["04"]))  # closed in the map
            self.assertIsNone(exercise("- ex04: try again.\n2) `ex06` — finish.", ["04","06"]))
            self.assertIsNone(exercise("- [x] ex04: checked.\n```md\n- ex06: example.\n```", ["04","06"]))
            self.assertEqual(exercise("Explain the remaining query.", ["06"], '---\nstudy_key: "sqlb1-ex06"\n---\n')[0],"06")
            self.assertIsNone(exercise("- ex04: try again.", ["04","06"], '---\nstudy_key: sqlb1-ex06\n---\n'))
