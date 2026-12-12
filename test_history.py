import contextlib
from datetime import datetime
import io
import json
from pathlib import Path
import tempfile
import unittest

import build_history as history
import extract


def section(name, count=0):
    return {"name": name, "id": json.dumps(["set.mm", name], separators=(",", ":")),
            "level": 1, "line": 1, "p": count, "a": 0}


def snapshot(date, areas, theorems=(), highlights=()):
    return {"date": date, "sections": {"name": "set.mm", "id": '["set.mm"]',
            "level": 0, "p": 0, "a": 0, "children": areas}, "defs": {},
            "mm100": {"theorems": list(theorems)}, "highlights": {"theorems": list(highlights)}}


def assertion(name):
    return {"kind": "p", "section": section(name)["id"]}


class HistoryTests(unittest.TestCase):
    def test_calendar_cutoffs(self):
        self.assertEqual(list(history.months("2025-12", "2026-02")), [
            "2025-12-01T00:00:00Z", "2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"])

    def test_moves_and_deleted_areas_reach_parent_counts(self):
        before = snapshot("2026-01-01", [section("A", 2), section("C", 1)])
        old = {"move": assertion("A"), "gone": assertion("A"), "keep": assertion("C")}
        history.annotate(before, old)
        after = snapshot("2026-02-01", [section("B", 2), section("C", 1)])
        new = {"move": assertion("B"), "added": assertion("B"), "keep": assertion("C")}
        history.annotate(after, new, before, old)
        self.assertEqual(after["sections"]["change"], {
            "added": 1, "removed": 1, "movedIn": 1, "movedOut": 1, "delta": 0, "new": False})
        b = after["sections"]["children"][0]["change"]
        self.assertTrue(b["new"])
        self.assertEqual((b["added"], b["movedIn"], b["delta"]), (1, 1, 2))
        self.assertEqual(after["removedSections"][0]["removed"], 1)

    def test_new_theorems_use_number_not_proof_label(self):
        before = snapshot("2026-01-01", [section("A")], [{"n": 84, "label": "old-proof"}])
        history.annotate(before, {})
        self.assertFalse(before["mm100"]["theorems"][0]["new"])
        after = snapshot("2026-02-01", [section("A")], [
            {"n": 84, "label": "renamed-proof"}, {"n": 1, "label": "new-achievement"}],
            [{"n": None, "label": "new-highlight"}])
        history.annotate(after, {}, before, {})
        self.assertEqual([t["new"] for t in after["mm100"]["theorems"]], [False, True])
        self.assertTrue(after["highlights"]["theorems"][0]["new"])

    def test_extraction_disambiguates_repeated_headers_and_intro(self):
        border = "#*" * 20
        header = f"$(\n{border}\nRepeated\n{border}\n$)\n"
        with tempfile.TemporaryDirectory() as temporary:
            d = Path(temporary)
            (d / "set.mm").write_text("df-intro $a |- intro $.\n" + header +
                                     "df-one $a |- one $.\n" + header + "two $p |- two $= ? $.\n")
            with contextlib.redirect_stderr(io.StringIO()):
                assertions = extract.main(str(d / "set.mm"), str(d / "sections.js"), "test")
            tree = history.read_js(d / "sections.js")
            leaves = [n for n in history.nodes(tree) if "children" not in n]
            self.assertEqual(len({n["id"] for n in leaves}), 3)
            self.assertEqual(len(assertions), 3)
            self.assertEqual(assertions["df-intro"]["section"], '["set.mm","(intro)"]')
            self.assertNotEqual(assertions["df-one"]["section"], assertions["two"]["section"])

    def test_published_snapshots_are_consistent(self):
        folder = Path(__file__).parent / "history"
        manifest = json.loads((folder / "manifest.json").read_text())
        self.assertEqual(len(manifest["snapshots"]), 12)
        previous = None
        for entry in manifest["snapshots"]:
            with self.subTest(month=entry["date"]):
                data = json.loads((folder / entry["file"]).read_text())
                tree = data["sections"]
                all_nodes = list(history.nodes(tree))
                self.assertEqual(len(all_nodes), len({n["id"] for n in all_nodes}))
                self.assertEqual(data["commit"], entry["commit"])
                self.assertLessEqual(datetime.fromisoformat(data["sourceDate"]),
                                     datetime.fromisoformat(data["date"] + "T00:00:00+00:00"))
                self.assertEqual(history.totals(tree, data["defs"]), entry["stats"])
                leaves = {str(n["line"]): n for n in all_nodes if "children" not in n}
                self.assertTrue(set(data["defs"]).issubset(leaves))
                self.assertTrue(data["msc"]["sections"])
                self.assertTrue(set(data["msc"]["sections"]).issubset(leaves))
                for theorem in data["mm100"]["theorems"] + data["highlights"]["theorems"]:
                    self.assertIn(str(theorem["line"]), leaves)
                if previous:
                    delta = tree["total"] - previous["sections"]["total"]
                    self.assertEqual(tree["change"]["delta"], delta)
                    self.assertEqual(tree["change"]["added"] - tree["change"]["removed"], delta)
                    self.assertEqual(tree["change"]["movedIn"], tree["change"]["movedOut"])
                else:
                    self.assertIsNone(data["previous"])
                previous = data


if __name__ == "__main__":
    unittest.main()
