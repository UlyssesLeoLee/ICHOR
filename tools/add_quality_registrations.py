"""Create .quality dual registrations from tools/quality-specs.json.

Each spec entry: {source, design, test, strategy, verification}.
Existing registration files are never overwritten; run
`python tools/sync_quality_registrations.py` afterwards to fill Source-SHA256.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPECS = ROOT / 'tools' / 'quality-specs.json'
ZERO = '0' * 64

for spec in json.loads(SPECS.read_text(encoding='utf-8')):
    src = spec['source']
    entries = [
        (ROOT / '.quality' / 'docs' / (src + '.md'), 'Technical Design', spec['design'], spec['verification']),
    ]
    if spec.get('strategy'):
        entries.append((ROOT / '.quality' / 'test-design' / (src + '.md'), 'Test Strategy', spec['strategy'], spec['verification']))
    for path, heading, body, verification in entries:
        if path.exists():
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        lines = [
            f'# {heading}: `{src}`',
            '',
            f'Source: `{src}`',
            f'Source-SHA256: `{ZERO}`',
            'Design authority: docs/81-S5-LOCAL-STACK.md §1–§2',
            '',
            '## Responsibility' if heading == 'Technical Design' else '## Test Strategy',
            body,
            '',
            '## Verification',
            verification,
            '',
        ]
        path.write_text('\n'.join(lines), encoding='utf-8', newline='\n')
        print('created', path.relative_to(ROOT))
