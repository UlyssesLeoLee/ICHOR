#!/usr/bin/env python3
"""Shared validation primitives for human WBS sign-off / risk-waiver ingestion.

Both `tools/waiver_to_signoff.py` and `tools/ingest_review_signoff.py` must
apply the same named-human and placeholder rules so no template can be
transcribed into a valid sign-off through the weaker of the two paths.
"""
from __future__ import annotations

import re

BANNED_REVIEWER = re.compile(r'^(ai|bot|auto|agent|local-qa|system|claude|codebuddy|test|qa-bot)', re.I)
NAME_PLACEHOLDER = re.compile(
    r'[<＜>＞\[\]【】（）()]|待填|待定|待补充|未填写|示例|模板|template|placeholder|'
    r'\btodo\b|\bTBD\b|xxx|real name|真实姓名|anonymous|匿名|\bN/?A\b|\bnone\b|\bnull\b|\bunknown\b',
    re.I,
)
RISK_PLACEHOLDER = re.compile(
    r'待填|待定|待补充|未填写|示例|模板|template|placeholder|\btodo\b|\bTBD\b|xxx|real name|真实姓名',
    re.I,
)
NEGATED_ACCEPTANCE = re.compile(
    r'不接受|拒绝|不予接受|不承担|not accept|do not accept|decline|reject', re.I,
)
WAIVER_ID_RE = re.compile(r'[A-Za-z0-9_-]{4,64}')


def named_human(name: str) -> bool:
    """True only for a stripped, non-placeholder, non-automated human name."""
    name = str(name or '').strip()
    return (2 <= len(name) <= 40
            and not BANNED_REVIEWER.search(name)
            and not NAME_PLACEHOLDER.search(name)
            and bool(re.search(r'[\u4e00-\u9fffA-Za-z]', name)))


def valid_waiver_id(waiver_id: str) -> bool:
    waiver_id = str(waiver_id or '').strip()
    return bool(WAIVER_ID_RE.fullmatch(waiver_id)) and not NAME_PLACEHOLDER.search(waiver_id)
