"""Validation tests for tools/ingest_review_signoff.py (dry-run only, no WBS writes)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKET = ROOT / 'docs' / 'evidence' / 'WBS-REVIEW-SIGNOFF-PACKET.json'
TOOL = ROOT / 'tools' / 'ingest_review_signoff.py'


class SignoffValidation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        packet = json.loads(PACKET.read_text(encoding='utf-8'))
        cls.no_block = next(e['id'] for e in packet['entries'] if e['criticalBlocker'] == '否')
        cls.yes_block = next(e['id'] for e in packet['entries'] if e['criticalBlocker'] == '是')
        cls.base = {
            'contract': 'ai-wbs-human-signoff/v1',
            'waivers': [{'id': 'WAIVER-TEST-001', 'approvedBy': 'QA 负责人',
                         'riskAccepted': True, 'scope': [cls.yes_block]}],
            'verdicts': [
                {'id': cls.no_block, 'reviewer': '复核员甲', 'verdict': '通过', 'evidenceChecked': True},
                {'id': cls.yes_block, 'reviewer': '复核员乙', 'verdict': '豁免通过',
                 'evidenceChecked': True, 'waiverReference': 'WAIVER-TEST-001'},
            ],
        }

    def run_tool(self, doc, expect_ok):
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False)
            path = f.name
        try:
            r = subprocess.run([sys.executable, str(TOOL), '--signoff', path, '--dry-run'],
                               capture_output=True, text=True, cwd=ROOT)
            self.assertEqual(r.returncode == 0, expect_ok, (r.stdout, r.stderr))
            return (r.stdout or r.stderr).strip()
        finally:
            os.unlink(path)

    def test_valid_signed_batch(self):
        out = self.run_tool(self.base, True)
        self.assertIn('accepted=2', out)
        self.assertIn('DRY RUN', out)

    def test_reject_anonymous_reviewer(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][0]['reviewer'] = 'ai:bot'
        self.assertIn('named human', self.run_tool(doc, False))

    def test_reject_placeholder_reviewer_and_waiver(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][0]['reviewer'] = '<真实姓名>'
        self.assertIn('named human', self.run_tool(doc, False))
        doc = json.loads(json.dumps(self.base))
        doc['waivers'][0]['approvedBy'] = '待填写'
        self.assertIn('named human', self.run_tool(doc, False))

    def test_reject_unbacked_waiver(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][1]['waiverReference'] = 'NO-SUCH-WAIVER'
        self.assertIn('waiver', self.run_tool(doc, False))

    def test_reject_already_closed_or_unknown_id(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][0]['id'] = 'ATS-101'
        self.assertIn('already-closed', self.run_tool(doc, False))

    def test_reject_blocker_without_waiver_or_environment_evidence(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][1] = {'id': self.yes_block, 'reviewer': '复核员乙',
                              'verdict': '通过', 'evidenceChecked': True}
        self.assertIn('criticalBlocker', self.run_tool(doc, False))

    def test_reject_unchecked_evidence(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][0]['evidenceChecked'] = False
        self.assertIn('evidenceChecked', self.run_tool(doc, False))

    def test_reject_unbacked_waiver_reference_on_pass(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][1] = {'id': self.yes_block, 'reviewer': '复核员乙',
                              'verdict': '通过', 'evidenceChecked': True,
                              'waiverReference': 'NO-SUCH-WAIVER'}
        self.assertIn('waiver', self.run_tool(doc, False))

    def test_reject_waiver_shortcut_on_pass_verdict(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][1]['verdict'] = '通过'
        doc['verdicts'][1]['environmentEvidence'] = 'docs/evidence/ATS-103/01-export-and-proxy-verification.log'
        self.assertIn('豁免通过', self.run_tool(doc, False))

    def test_reject_bot_waiver_approver_and_non_bool_risk(self):
        doc = json.loads(json.dumps(self.base))
        doc['waivers'][0]['approvedBy'] = 'ai:bot'
        self.assertIn('named human', self.run_tool(doc, False))
        doc = json.loads(json.dumps(self.base))
        doc['waivers'][0]['riskAccepted'] = 'false'
        self.assertIn('riskAccepted=true', self.run_tool(doc, False))

    def test_reject_arbitrary_or_meta_environment_evidence(self):
        for ev in ('package.json', 'docs/evidence/WBS-COMPLETION-PROOF.md', '../CHECKSUMS.sha256'):
            doc = json.loads(json.dumps(self.base))
            doc['verdicts'][1] = {'id': self.yes_block, 'reviewer': '复核员乙',
                                  'verdict': '通过', 'evidenceChecked': True,
                                  'environmentEvidence': ev}
            self.assertIn('environmentEvidence', self.run_tool(doc, False))

    def test_accept_committed_environment_evidence_dry_run(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][1] = {'id': self.yes_block, 'reviewer': '复核员乙',
                              'verdict': '通过', 'evidenceChecked': True,
                              'environmentEvidence': 'docs/evidence/ATS-103/01-export-and-proxy-verification.log'}
        self.assertIn('accepted=2', self.run_tool(doc, True))

    def test_reject_cross_wbs_and_summary_environment_evidence(self):
        for ev in ('docs/evidence/ATS-109/01-probe-reporter.log',
                   'docs/evidence/ATS-103/README.md',
                   'docs/evidence/SELF-TEST/README.md',
                   'docs/evidence/PLATFORM-MATRIX.md'):
            doc = json.loads(json.dumps(self.base))
            doc['verdicts'][1] = {'id': self.yes_block, 'reviewer': '复核员乙',
                                  'verdict': '通过', 'evidenceChecked': True,
                                  'environmentEvidence': ev}
            self.assertIn('environmentEvidence', self.run_tool(doc, False))

    def test_reject_whitespace_bot_wildcard_scope_and_list_waiver_ref(self):
        doc = json.loads(json.dumps(self.base))
        doc['waivers'][0]['approvedBy'] = ' ai:bot'
        self.assertIn('named human', self.run_tool(doc, False))
        doc = json.loads(json.dumps(self.base))
        doc['waivers'][0]['scope'] = ['*']
        self.assertIn('does not explicitly cover', self.run_tool(doc, False))
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][1]['waiverReference'] = ['WAIVER-TEST-001']
        self.assertIn('waiverReference must be a string', self.run_tool(doc, False))

    def test_reject_tbd_placeholder_and_accept_real_international_name(self):
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][0]['reviewer'] = 'TBD'
        self.assertIn('named human', self.run_tool(doc, False))
        doc = json.loads(json.dumps(self.base))
        doc['verdicts'][0]['reviewer'] = 'Todor Todorov'
        self.assertIn('accepted=2', self.run_tool(doc, True))

    def test_require_baseline_failure_disposition_for_ats203_308_403(self):
        for wid in ('ATS-203', 'ATS-308', 'ATS-403'):
            doc = {'contract': 'ai-wbs-human-signoff/v1', 'verdicts': [
                {'id': wid, 'reviewer': '复核员甲', 'verdict': '通过', 'evidenceChecked': True,
                 'note': '证据齐备'}]}
            self.assertIn('BASELINE-FAILURES', self.run_tool(doc, False))
            doc['verdicts'][0]['note'] = '已核对 BASELINE-FAILURES 并完成复跑处置'
            self.assertIn('accepted=1', self.run_tool(doc, True))


if __name__ == '__main__':
    unittest.main(verbosity=2)
