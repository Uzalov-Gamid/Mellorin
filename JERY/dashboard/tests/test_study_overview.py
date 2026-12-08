"""Study & Projects keeps its row style when a scheduled assessment gives way to a retake."""
from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard.overview import study_card


class StudyOverviewTests(unittest.TestCase):
    now = datetime(2030, 3, 5, 12, tzinfo=timezone.utc)

    def test_retakes_use_card_rows_and_their_own_preparation_records(self):
        retakes = [{'path': 'Courses/one.md', 'label': 'Syntax <A>'},
                   {'path': 'Courses/two.md', 'label': 'Parsing'}]
        details = {'kind': 'Пересдача', 'links': [{'path': 'Courses/two.md'}],
                   'score': 0, 'target': 15, 'examTasks': '1'}
        expired = {'kind': 'Сдача', 'tick': {'id': 'expired', 'start': '2030-03-01T10:00:00+00:00'}}
        html = study_card(self.now, [expired, details], retakes, {})
        self.assertEqual(html.count('class="jd-task-row ov-retake"'), 2)
        first, second = html.split('</a>')[:2]
        self.assertIn('Syntax &lt;A&gt;', first)
        self.assertIn('jeryRetake=Courses%2Fone.md', first)
        self.assertNotIn('jd-task-meta', first)
        self.assertIn('jeryRetake=Courses%2Ftwo.md', second)
        self.assertIn('0 / 15 points · 1 exam problem</small>', second)

    def test_upcoming_assessment_keeps_its_task_link(self):
        start = '2030-03-06T10:00:00+00:00'
        exam = {'kind': 'Сдача', 'tick': {'id': 'quiz', 'start': start}}
        task = {'id': 'quiz', 'title': 'Syntax quiz', 'startDate': start}
        html = study_card(self.now, [exam], [{'path': 'retake.md', 'label': 'Syntax'}], {'quiz': task})
        self.assertIn('jeryTask=quiz', html)
        self.assertIn('College · upcoming assessments', html)
        self.assertNotIn('jeryRetake=', html)

    def test_empty_state_does_not_create_a_link(self):
        html = study_card(self.now, [], [], {})
        self.assertIn('No upcoming assessments.', html)
        self.assertNotIn('<a ', html)
