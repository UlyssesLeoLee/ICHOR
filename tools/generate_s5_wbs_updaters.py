"""Generate the 15 surgical WBS updaters for ATS-114/116 and ATS-503..518.

Every updater writes `待审核 / 1 / 0` (work delivered with real local evidence,
awaiting human/external acceptance) and refuses to run unless its evidence
probe JSON exists and has zero failures. Never fabricates `已完成` or PASS for
externally blocked ST-013/014/020, Docker/WSL, OIDC/S3/GitHub production or
pilot UAT. Also registers the 15 exclusive markers and D6/D7 narrative
fragments in tools/wbs_common.py.
"""
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
SPECS = [
    ('ATS-114', 'docs/evidence/ATS-114/st-matrix.json', 21,
     'Windows 真 Chromium ST-001~024 实测 21/24 PASS；ST-013 物理断网、ST-014 同 LAN 他机、ST-020 macOS/Linux 为 PENDING；不写阻断项为零，按未封板处理'),
    ('ATS-116', 'docs/evidence/ATS-116/v011-seal-decision.md', None,
     'v0.1.1 封板判定 NOT_SEALED：ATS-114 三项外部阻断未取得证据/豁免，ATS-115 发行包已实测但缺签名与多 OS；不签发验收单'),
    ('ATS-503', 'docs/evidence/ATS-503/enrollment-reconnect.json', 7,
     'Ed25519 挑战注册/签名作业/断线重连与租约回收本地 HTTP 实测 7/7；跨主机 LAN/云节点、TPM 与 Linux 真机未验证'),
    ('ATS-504', 'docs/evidence/ATS-504/worktree-isolation.json', 12,
     '精确 40-hex Git SHA worktree、路径/符号链接包含、配额与清理真 Git 夹具实测 12/12；容器 cgroup 与远程节点文件系统未验证'),
    ('ATS-505', 'docs/evidence/ATS-505/ci-backfill.json', 7,
     'GitHub Actions 派发幂等、HMAC webhook 回填与双向追踪回环实测 7/7；真实 GitHub Actions/仓库 token 未验证'),
    ('ATS-507', 'docs/evidence/ATS-507/oidc-rbac.json', 5,
     'OIDC/JWKS(RS256/ES256) 验签、会话签发/过期/人工撤销与回环 IdP 实测；真实外部 IdP 未验证'),
    ('ATS-508', 'docs/evidence/ATS-508/oidc-rbac.json', 5,
     'Viewer/Editor/Executor/Admin 默认拒绝矩阵与 SHA-256 哈希链审计实测；外部防篡改存储未验证'),
    ('ATS-509', 'docs/evidence/ATS-509/s3-evidence.json', 7,
     'S3 兼容分段上传/断点续传、SHA-256 复算、租户隔离与生命周期本地端点实测 7/7；真实 AWS S3/MinIO 未验证'),
    ('ATS-510', 'docs/evidence/ATS-510/sync-conflict.json', 7,
     '本地优先元数据同步、Git 正文不双写、SYNC_CONFLICT 与人工确认解决回环实测 7/7；多端生产压测未验证'),
    ('ATS-513', 'docs/evidence/ATS-513/team-console.json', 7,
     '团队工作区/Runner 状态/审计页面真 Chromium 实测 7/7 且零 pageError；真实多租户生产数据与 OIDC 登录态未验证'),
    ('ATS-514', 'docs/evidence/ATS-514/exploration-poc.json', 4,
     '范围/时间双预算探索与人工确认候选用例实测 4/4，候选不自动入基线；真实外部模型与试点仓库未验证'),
    ('ATS-515', 'docs/evidence/ATS-515/load-soak.json', 7,
     '48 作业/2 租户/4 并发 + socket 级断连恢复与证据完整性长稳实测 7/7；ST-013 物理断网与多机负载未验证'),
    ('ATS-516', 'docs/evidence/ATS-516/security-probe.json', 11,
     '越权/租户混淆/路径穿越/未签名节点/伪造 webhook/出口白名单/SPDX 许可 11/11 对抗实测；第三方授权渗透未验证'),
    ('ATS-517', 'docs/evidence/ATS-517/upgrade-rollback.json', 7,
     'Windows 签名清单、升级/回滚与 Bridge 重启隔离实测 7/7；真实 Authenticode 证书与 macOS/Linux 安装包未验证'),
    ('ATS-518', 'docs/evidence/ATS-518/uat-readiness.json', 6,
     'UT/IT/ST/门禁/SBOM/探针就绪度汇总 6/6；试点用户 UAT 与最终出厂签字 PENDING_HUMAN，不宣称 v1.0 出厂验收'),
]

TEMPLATE = '''"""%(ats)s: sync docs/WBS.xlsx 「开发WBS」row for %(ats)s.

Surgical XML patch only; refuses to write unless the committed evidence probe
is green. Status is 待审核 / 1 / 0 (locally delivered, awaiting human or
external acceptance); never fabricates 已完成 or PASS for blocked items.
"""
import argparse
import json
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / '%(evidence)s'
STATUS = '待审核'
MARKER = '【%(ats)s】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    if not EVIDENCE.is_file():
        raise SystemExit('refusing to write: %(ats)s evidence missing')
    text = EVIDENCE.read_text(encoding='utf-8')
    if '%(json)s' == 'yes':
        r = json.loads(text)
        if r.get('fail', 0) != 0 or r.get('pass', 0) < %(minpass)s:
            raise SystemExit('refusing to write: %(ats)s probe is not green')
    elif 'NOT_SEALED' not in text:
        raise SystemExit('refusing to write: %(ats)s decision evidence missing')
    return '%(note)s'


def main():
    parser = argparse.ArgumentParser(description='sync the %(ats)s row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, '%(ats)s')
    note = build_note()
    if cell_text(xml2, rid, 'N') not in TERMINAL_STATUSES:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
    xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
    parts[SHEET2] = xml2.encode('utf-8')
    xml1 = parts[SHEET1].decode('utf-8')
    d = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(d['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(d['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(d['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')
    write_parts(target, parts, infos)
    print(f'updated {target}: %(ats)s -> {STATUS}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
'''


def main():
    for ats, evidence, minpass, note in SPECS:
        is_json = evidence.endswith('.json')
        path = TOOLS / f'update_wbs_{ats.lower().replace("-", "")}.py'
        path.write_text(TEMPLATE % {
            'ats': ats,
            'evidence': evidence,
            'json': 'yes' if is_json else 'no',
            'minpass': minpass if minpass is not None else 0,
            'note': note,
        }, encoding='utf-8', newline='\n')
        print('generated', path.name)

    common = TOOLS / 'wbs_common.py'
    text = common.read_text(encoding='utf-8')
    markers_tail = "           '【ATS-114】', '【ATS-303】', '【ATS-306】', '【ATS-318】', '【ATS-319】')"
    new_markers = ("           '【ATS-114】', '【ATS-303】', '【ATS-306】', '【ATS-318】', '【ATS-319】',\n"
                   "           '【ATS-116】', '【ATS-503】', '【ATS-504】', '【ATS-505】', '【ATS-507】', '【ATS-508】',\n"
                   "           '【ATS-509】', '【ATS-510】', '【ATS-513】', '【ATS-514】', '【ATS-515】', '【ATS-516】',\n"
                   "           '【ATS-517】', '【ATS-518】')")
    assert markers_tail in text
    text = text.replace(markers_tail, new_markers, 1)
    anchor = "    '【ATS-319】': {\n"
    idx = text.index(anchor)
    end = text.index("\n}", idx)
    fragments = []
    for ats, evidence, minpass, note in SPECS:
        fragments.append(f"    '【{ats}】': {{\n"
                         f"        'D6': '{note}',\n"
                         f"        'D7': '证据 {evidence}；外部授权项与未验证边界见 docs/81-S5-LOCAL-STACK.md 与 docs/82-ATS517-RELEASE-RUNBOOK.md',\n"
                         f"    }},")
    text = text[:end] + '\n' + '\n'.join(fragments) + text[end:]
    common.write_text(text, encoding='utf-8', newline='\n')
    print('updated', common.name)


if __name__ == '__main__':
    main()
