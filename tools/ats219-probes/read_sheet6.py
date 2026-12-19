"""ATS-219 — read the 需求追踪 sheet (sheet6) of docs/WBS.xlsx, READ-ONLY.

Standard library only; reuses wbs_common's hand parser (the workbook is
never re-saved). Column A holds comma-separated requirement keys, possibly
with ranges like ``FR-001~020``. Prints JSON: {"keys": [...], "rows": N}.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wbs_common as w  # noqa: E402

SHEET6 = 'xl/worksheets/sheet6.xml'


def expand(token):
    token = token.strip()
    m = re.fullmatch(r'(FR|NFR)-(\d{3})~(\d{2,3})', token)
    if m:
        kind, lo, hi = m.group(1), int(m.group(2)), int(m.group(3))
        return [f'{kind}-{i:03d}' for i in range(lo, hi + 1)]
    m = re.fullmatch(r'(FR|NFR)-(\d{3})', token)
    if m:
        return [token]
    return []


def main():
    xlsx = sys.argv[1] if len(sys.argv) > 1 else None
    parts = w.read_parts(xlsx)
    rows = w.sheet_cells(parts, SHEET6)
    keys = set()
    data_rows = 0
    for rid in sorted(rows):
        a = rows[rid].get('A', '')
        if rid <= 4 or not a:
            continue
        found = []
        for token in a.split(','):
            found.extend(expand(token))
        if found:
            data_rows += 1
            keys.update(found)
    print(json.dumps({'keys': sorted(keys), 'rows': data_rows}, ensure_ascii=False))


if __name__ == '__main__':
    main()