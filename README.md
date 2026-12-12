# set.mm map

A buildless D3 map of set.mm, grouped by source sections or MSC. Run a static
server in this directory, then open the printed URL:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

The timeline requires HTTP (opening `index.html` as a file blocks JSON loading).
The existing JavaScript datasets remain a fallback if history is unavailable.

## Monthly history

The checked-in history covers January–December 2026. A tick means the database
state at **00:00 UTC on the first day of that month**. January is the baseline;
subsequent changes compare adjacent monthly snapshots. December's changes
therefore describe November, rather than the incomplete month of December.

To retrieve sufficient source history without changing the set.mm working tree:

```sh
git -C ../set.mm fetch --no-tags --shallow-since=2025-12-01 upstream \
  refs/heads/develop:refs/remotes/upstream/develop
```

Generate or refresh assets with Python 3.11+:

```sh
python3 build_history.py --repo ../set.mm --ref upstream/develop \
  --start 2026-01 --through 2026-12
```

The builder pins the source tip, chooses the last first-parent ancestor at each
cutoff, and reads files with `git show`; it does not switch branches or modify
set.mm. It rejects missing/shallow-boundary revisions instead of inventing a
snapshot. `history/manifest.json` records exact source commits and dates. Only
monthly bundles and a separate latest bundle are published; full statement-label
indexes are used during the build and discarded. Commit all generated history
files together when refreshing them. The generator does not fetch automatically.

MSC always loads `history/latest.json`, and the history controls are disabled in
MSC view. Switching back restores the selected month and surviving section focus.
Current MSC mappings, concept cards from the sibling `prove4mm` repository (when
present), and curated theorem catalogs are applied to historical source files.
They describe today's classification, rather than historical MSC annotations.

## Reading changes

- Teal outlines identify newly appearing section paths; amber outlines identify
  areas whose statement counts increased. Counts include `$p` and `$a`.
- Matching sections animate for 700 ms. Colors are determined by section identity
  and siblings retain source order. Reduced-motion preferences disable animations.
- Newly available Highlights and Freek's/Metamath 100 entries get outlined badges
  and a “new this month” tag in the panel. Metamath 100 entries are compared by
  theorem number, so another proof or a recognized label rename does not count as
  another achievement. Latest and historical HTML links plus source comment tags
  are used to recognize proofs.
- “Changes this month” keeps changes accessible after the pulse fades, including
  additions, removals, transfers between sections, and vanished areas.
- Map area is relative to the selected snapshot; the header and tooltips show
  absolute counts. Growing statement counts do not guarantee growing screen area.

Section identity uses the full title path, with an occurrence suffix for duplicate
sibling titles. Renaming or reorganizing a section creates a new area identity;
retained assertion labels are reported as transfers, rather than new assertions.
Renaming an assertion label is reported as a removal and addition. A curated
highlight renamed to an unrecognized label requires updating `highlights.toml`.
Snapshots report contents, not independent proof verification results.

Use `?month=2026-03` to link to a selected month. Playback advances monthly every
three seconds and stops at the last snapshot.

## Contributors

The Contributors view is a heatmap of mathbox authors (rows) by two-digit MSC class
(columns), for the selected month and size metric. Click a column to rank authors in
that area, a cell to list the sections behind it, or a name to open that mathbox.

Classes come from the section rules in `msc-map.toml` (`msc.sections` in the data);
per-definition overrides are not applied. A section with codes in several classes
counts in each, so cells can add up to more than the row total. Only mathboxes are
counted: work already moved to the main part of set.mm is not credited.

## Checks

```sh
python3 -m unittest -v test_history.py
node --check app.js
```

Browser checks should cover both layouts, rapid scrubbing, first/last tick bounds,
play/pause, preserving focus and panel contents, switching to MSC during loading,
reduced motion, an empty metric, and a failed snapshot request followed by retry.
