"""Icon guard: every mdi: icon used by the integration and card must be
present in the verified MDI allowlist (tests/mdi_allowlist.json) — itself
checked live against @mdi/svg when it was created.

Rationale: an icon that does not exist in MDI renders as nothing — the
school-schedule card shipped a button without an icon for weeks before a
guard like this locked the class of bug down.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ALLOW = json.loads((ROOT / "tests" / "mdi_allowlist.json").read_text(encoding="utf-8"))

SOURCES = [
    ROOT / "custom_components" / "llm_usage_monitor" / "sensor.py",
    ROOT / "custom_components" / "llm_usage_monitor" / "llm-usage-card.js",
    ROOT / "llm-usage-card.js",
]


def _icons_in(path: Path) -> set[str]:
    return set(re.findall(r"mdi:([a-z0-9-]+)", path.read_text(encoding="utf-8")))


def test_all_icons_exist_in_mdi():
    used: set[str] = set()
    for src in SOURCES:
        assert src.is_file(), f"missing source: {src}"
        used |= _icons_in(src)
    assert used, "no icons found — extraction broken?"
    unknown = sorted(used - set(ALLOW))
    assert not unknown, (
        f"Icons not in the verified MDI allowlist: {unknown}. "
        "Verify they exist at https://pictogrammers.com/library/mdi/ and add them "
        "to tests/mdi_allowlist.json."
    )


def test_allowlist_has_no_stale_entries():
    used: set[str] = set()
    for src in SOURCES:
        used |= _icons_in(src)
    stale = sorted(set(ALLOW) - used - {"_verified_against"})
    assert not stale, f"Allowlist contains icons no longer used (remove): {stale}"
