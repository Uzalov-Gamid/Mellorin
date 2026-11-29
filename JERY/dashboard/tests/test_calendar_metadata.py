import copy
from pathlib import Path
import sys
import tempfile
import unittest
import uuid
from unittest.mock import patch
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from dashboard import calendar_edit


class MetadataTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patcher = patch.object(calendar_edit, "STORE", Path(directory.name))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.rows = {"a": {"id":"a","projectId":"p","status":0,"title":"Task","tags":["phone"]},
                     "parent": {"id":"parent","projectId":"p","status":0,"title":"Parent"}}
        self.writes = []
        self.drop = False
        self.ignore = False

    def read(self, *args):
        if args[:2] == ("task","get"):
            return copy.deepcopy(self.rows[args[3]])
        if args[:2] == ("project","data"):
            return {"tasks": list(self.rows.values())}
        self.assertEqual(args[:2], ("task","update"))
        self.writes.append(args)
        row = self.rows[args[2]]
        if not self.ignore:
            if "--tags" in args:
                row["tags"] = list(filter(None,args[args.index("--tags")+1].split(",")))
            elif "--parent-id" in args:
                parent = args[args.index("--parent-id")+1]
                row["parentId"] = None if parent=="null" else parent
            else:
                row["status"] = int(args[-1].split("=")[1])
        if self.drop:
            self.drop = False
            raise TimeoutError("Connection lost after write")
        return copy.deepcopy(row)

    def req(self, action):
        return {"id":"a","pid":"p","request":str(uuid.uuid4()),"action":action,
                "before":{"parent":None,"title":"Task","status":self.rows["a"]["status"]},
                "rule":self.rows["a"].get("repeatFlag",""),"series":bool(self.rows["a"].get("repeatFlag"))}

    def apply(self, req):
        return calendar_edit.calendar_edit("metadata",req,self.read,"ticktick",ZoneInfo("Europe/Moscow"))

    def test_tags_retry_and_merge(self):
        req = self.req({"type":"tags","add":["new"],"remove":["old"]})
        self.rows["a"]["tags"].append("old")
        self.drop = True
        with self.assertRaises(TimeoutError): self.apply(req)
        self.assertEqual(self.rows["a"]["tags"], ["phone","new"])
        self.apply(req)
        self.apply(req)
        self.assertEqual(len(self.writes), 1)
        self.rows["a"]["tags"].append("later")
        self.apply(req)
        self.assertEqual(self.rows["a"]["tags"], ["phone","new","later"])

    def test_tag_edit_does_not_modify_a_task_completed_on_another_device(self):
        req = self.req({"type":"tags","add":["mac"],"remove":[]})
        self.rows["a"]["status"] = 2
        with self.assertRaisesRegex(ValueError,"status"): self.apply(req)
        self.assertEqual(self.writes, [])

    def test_parent_cycle_and_concurrent_change(self):
        req = self.req({"type":"parent","value":"parent"})
        self.rows["parent"]["parentId"] = "a"
        with self.assertRaisesRegex(ValueError,"ancestor"): self.apply(req)
        del self.rows["parent"]["parentId"]
        self.rows["a"]["parentId"] = "other"
        with self.assertRaisesRegex(ValueError,"changed"): self.apply(req)
        del self.rows["a"]["parentId"]
        self.apply(req)
        self.assertEqual(self.rows["a"]["parentId"], "parent")
        self.assertEqual(len(self.writes),1)

    def test_abandon_reopen_and_protect_descendants(self):
        req = self.req({"type":"abandon"})
        with self.assertRaisesRegex(ValueError,"Confirm"): self.apply(req)
        req["confirmedId"] = "a"
        self.rows["parent"]["parentId"] = "a"
        with self.assertRaisesRegex(ValueError,"subtasks"): self.apply(req)
        del self.rows["parent"]["parentId"]
        self.apply(req)
        self.assertEqual(-1,self.rows["a"]["status"])
        req = self.req({"type":"reopen"}) | {"confirmedId":"a"}
        self.apply(req)
        self.assertEqual(0,self.rows["a"]["status"])
        self.rows["a"]["status"]=2
        req=self.req({"type":"reopen"}) | {"confirmedId":"a"}
        self.apply(req)
        self.assertEqual(0,self.rows["a"]["status"])

    def test_server_rejection_and_unconfirmed_series(self):
        self.rows["a"]["repeatFlag"]="RRULE:FREQ=DAILY"
        req = self.req({"type":"abandon"}) | {"confirmedId":"a","series":False}
        with self.assertRaisesRegex(ValueError,"occurrences"): self.apply(req)
        req["series"]=True
        self.ignore=True
        with self.assertRaisesRegex(ValueError,"did not confirm"): self.apply(req)
        self.ignore=False
        self.apply(req)
        self.assertEqual(-1,self.rows["a"]["status"])
