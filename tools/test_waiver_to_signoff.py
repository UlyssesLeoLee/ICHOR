#!/usr/bin/env python3
"""Validation tests for human-signed text waiver transcription."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import waiver_to_signoff as w2s

PACKET = json.loads(w2s.PACKET.read_text(encoding='utf-8'))
BASE = """签字人: 张复核
豁免编号: WAIVER-2026-901
风险接受: 本人接受未验证外部环境的剩余风险
范围: ALL-BLOCKED
签署日期: 2026-12-30
"""


class WaiverTranscriptionTests(unittest.TestCase):
    def test_all_blocked_scope_and_ingestion_dry_run(self):
        doc = w2s.parse_waiver(BASE, PACKET)
        blocked = [e['id'] for e in PACKET['entries'] if e['criticalBlocker'] == '是']
        self.assertEqual([v['id'] for v in doc['verdicts']], blocked)
        self.assertEqual(doc['contract'], 'ai-wbs-human-signoff/v1')
        self.assertEqual(doc['waivers'][0]['approvedBy'], '张复核')
        self.assertTrue(doc['waivers'][0]['riskAccepted'])
        self.assertTrue(all(v['verdict'] == '豁免通过' and v['evidenceChecked'] for v in doc['verdicts']))
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False)
            path = f.name
        try:
            r = subprocess.run([sys.executable, 'tools/ingest_review_signoff.py',
                                '--signoff', path, '--dry-run'],
                               cwd=w2s.ROOT, capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn('accepted=' + str(len(blocked)), r.stdout)
        finally:
            os.unlink(path)

    def test_rejects_automated_reviewer(self):
        with self.assertRaises(SystemExit):
            w2s.parse_waiver(BASE.replace('张复核', 'ai:bot'), PACKET)

    def test_rejects_placeholder_signer(self):
        for fake in ('<真实姓名>', '待填写', 'Template Person', 'XXX'):
            with self.assertRaises(SystemExit):
                w2s.parse_waiver(BASE.replace('张复核', fake), PACKET)

    def test_rejects_missing_risk_acceptance(self):
        with self.assertRaises(SystemExit):
            w2s.parse_waiver(BASE.replace('风险接受: 本人接受未验证外部环境的剩余风险', '风险接受: 无'), PACKET)

    def test_rejects_negated_risk_acceptance(self):
        for sentence in ('本人不接受未验证外部环境的剩余风险', '拒绝接受上述风险'):
            with self.assertRaises(SystemExit):
                w2s.parse_waiver(
                    BASE.replace('风险接受: 本人接受未验证外部环境的剩余风险', '风险接受: ' + sentence),
                    PACKET)

    def test_rejects_unknown_wbs_scope(self):
        with self.assertRaises(SystemExit):
            w2s.parse_waiver(BASE.replace('ALL-BLOCKED', 'ATS-999'), PACKET)

    def test_all_pending_scope(self):
        doc = w2s.parse_waiver(BASE.replace('ALL-BLOCKED', 'ALL-PENDING'), PACKET)
        self.assertEqual(len(doc['verdicts']), len(PACKET['entries']))


if __name__ == '__main__':
    unittest.main()
