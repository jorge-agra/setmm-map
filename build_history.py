#!/usr/bin/env python3
"""Build static start-of-month snapshots from a pinned set.mm Git revision."""
import argparse
import contextlib
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import subprocess
import tempfile

import extract

HERE = Path(__file__).resolve().parent


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True)


def months(start, through):
    year, month = map(int, start.split("-"))
    end = datetime.strptime(through, "%Y-%m")
    while datetime(year, month, 1) <= end:
        yield f"{year:04d}-{month:02d}-01T00:00:00Z"
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)


def read_js(path):
    return json.loads(path.read_text().split(" = ", 1)[1].rstrip(";\n"))


def nodes(tree):
    yield tree
    for child in tree.get("children", []):
        yield from nodes(child)


def totals(tree, defs):
    return {"p": sum(n["p"] for n in nodes(tree)),
            "a": sum(n["a"] for n in nodes(tree)),
            "defs": sum(map(len, defs.values()))}


def annotate(snapshot, assertions, previous=None, previous_assertions=None):
    """Keep label indexes at build time; publish only per-area change summaries."""
    before = previous_assertions or {}
    local = {}
    def bump(section, key):
        counts = local.setdefault(section, {"added": 0, "removed": 0, "movedIn": 0, "movedOut": 0})
        counts[key] += 1
    if previous is not None:
        for label, item in assertions.items():
            old = before.get(label)
            if old is None:
                bump(item["section"], "added")
            elif old["section"] != item["section"]:
                bump(item["section"], "movedIn")
                bump(old["section"], "movedOut")
        for label, item in before.items():
            if label not in assertions:
                bump(item["section"], "removed")
    old_nodes = {n["id"]: n for n in nodes(previous["sections"])} if previous else {}
    new_nodes = {n["id"]: n for n in nodes(snapshot["sections"])}
    rolled = {}
    for section, counts in local.items():
        path = json.loads(section)
        for depth in range(1, len(path) + 1):
            key = json.dumps(path[:depth], ensure_ascii=False, separators=(",", ":"))
            total = rolled.setdefault(key, {k: 0 for k in counts})
            for k, count in counts.items(): total[k] += count

    def aggregate(node):
        children = [aggregate(c) for c in node.get("children", [])]
        own = rolled.get(node["id"], {})
        node["total"] = node["p"] + node["a"] + sum(c["total"] for c in children)
        change = {key: own.get(key, 0)
                  for key in ("added", "removed", "movedIn", "movedOut")}
        old = old_nodes.get(node["id"])
        # Previous trees have already been aggregated.
        change.update(delta=node["total"] - (old["total"] if old else 0) if previous else 0,
                      new=previous is not None and old is None)
        node["change"] = change
        return node
    aggregate(snapshot["sections"])
    for key in ("mm100", "highlights"):
        identity = lambda t: str(t["n"]) if t["n"] is not None else t["label"]
        seen = {identity(t) for t in previous[key]["theorems"]} if previous else set()
        for theorem in snapshot[key]["theorems"]:
            theorem["new"] = previous is not None and identity(theorem) not in seen
    # Retain vanished leaf areas for the change list, even though no shape remains.
    snapshot["removedSections"] = [
        {"id": key, "name": old["name"], "total": old["total"], **local.get(key, {})}
        for key, old in old_nodes.items() if key not in new_nodes and "children" not in old
    ]
    snapshot["stats"] = totals(snapshot["sections"], snapshot["defs"])
    snapshot["previous"] = previous["date"] if previous else None


def generate(repo, sha, directory, catalog):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "set.mm").write_text(git(repo, "show", f"{sha}:set.mm"))
    (directory / "mm_100.html").write_text(git(repo, "show", f"{sha}:mm_100.html"))
    log = io.StringIO()
    with contextlib.redirect_stderr(log):
        assertions = extract.main(str(directory / "set.mm"), str(directory / "sections.js"), sha,
                                  catalog=str(catalog))
    snapshot = {key: read_js(directory / f"{file}.js") for key, file in
                [("sections", "sections"), ("defs", "defs"), ("msc", "msc"),
                 ("mm100", "mm100"), ("highlights", "highlights")]}
    snapshot["commit"] = sha
    snapshot["sourceDate"] = git(repo, "show", "-s", "--format=%cI", sha).strip()
    return snapshot, assertions


def build(repo, ref, start, through, output):
    tip = git(repo, "rev-parse", ref).strip()  # pin once, so a moving remote cannot mix revisions
    cutoffs = list(months(start, through))
    if not cutoffs:
        raise ValueError("--through must be on or after --start")
    commits = []
    shallow_path = Path(git(repo, "rev-parse", "--path-format=absolute", "--git-path", "shallow").strip())
    boundaries = set(shallow_path.read_text().splitlines()) if shallow_path.exists() else set()
    for cutoff in cutoffs:
        sha = git(repo, "rev-list", "--first-parent", "-1", f"--before={cutoff}", tip).strip()
        if not sha or sha in boundaries:
            raise ValueError(f"Insufficient history for {cutoff}; fetch history before that date first")
        commits.append(sha)
    output.mkdir(parents=True, exist_ok=True)
    manifest = {"version": 1, "ref": tip, "interval": "month-start-utc", "snapshots": []}
    previous, previous_assertions = None, None
    with tempfile.TemporaryDirectory(prefix="setmm-history-") as temporary:
        tmp = Path(temporary)
        catalog = tmp / "catalog.html"
        catalog.write_text(git(repo, "show", f"{tip}:mm_100.html"))
        for cutoff, sha in zip(cutoffs, commits):
            snapshot, assertions = generate(repo, sha, tmp / "snapshot", catalog)
            snapshot["date"] = cutoff[:10]
            annotate(snapshot, assertions, previous, previous_assertions)
            filename = cutoff[:7] + ".json"
            (output / filename).write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n")
            manifest["snapshots"].append({"date": snapshot["date"], "commit": sha,
                                           "sourceDate": snapshot["sourceDate"], "file": filename,
                                           "stats": snapshot["stats"]})
            print(f"{cutoff[:7]} {sha[:12]} {snapshot['stats']}", flush=True)
            previous, previous_assertions = snapshot, assertions
        # Latest is used by MSC, independently of the selected historical month.
        latest, _ = generate(repo, tip, tmp / "latest", catalog)
        (output / "latest.json").write_text(json.dumps(latest, ensure_ascii=False, separators=(",", ":")) + "\n")
    # Write the manifest last, once every advertised asset exists.
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=HERE.parent / "set.mm")
    parser.add_argument("--ref", default="upstream/develop")
    parser.add_argument("--start", default="2026-01")
    parser.add_argument("--through", default=datetime.now(timezone.utc).strftime("%Y-%m"))
    parser.add_argument("--output", type=Path, default=HERE / "history")
    args = parser.parse_args()
    build(args.repo, args.ref, args.start, args.through, args.output)
