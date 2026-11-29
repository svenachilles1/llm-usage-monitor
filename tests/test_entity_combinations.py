"""Kombinatorischer HA-Kombinations-Audit (v1.0.12 Fehler-Klassen-Gate).

Verriegelt die Bug-Klasse „HA verwirft state_class/device_class-Kombination“:
29.11. lief state_class MEASUREMENT + device_class MONETARY seit v1.0.0
unbemerkt, weil der Legacy-Key den Credits-Sensor unavailable hielt — HA
validiert unavailable-Entities NIE, und unavailable-Pfade wurden von keiner
Verifikation aktiviert.

Gate-Regeln:
- Jede Sensor-Klasse wird mit Fake-Daten JEDES Plantyps instanziiert und der
  Pfad muss WIRKLICH AKTIV sein (native_value is not None) — ein Pfad, der
  beim eigenen Setup nie feuert, ist UNGETESTET, nicht „erprobt“.
- Die resultierende (device_class, state_class, unit)-Kombination muss in der
  erlaubten Paare-Tabelle stehen (unser Disziplin-Soll ist strenger als das
  HA-Minimum: monetary IMMER mit total, sonst werden Langzeit-Statistiken
  übersprungen).
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from custom_components.llm_usage_monitor import sensor as sensor_mod  # noqa: E402
from custom_components.llm_usage_monitor.const import (  # noqa: E402
    DATA_BALANCE,
    DATA_ERROR,
    DATA_PLAN,
    DATA_USAGE,
    DATA_USAGE_24H,
    DATA_USAGE_7D,
    KIND_NANOGPT_DAILY,
    KIND_NANOGPT_SUBSCRIPTION,
    KIND_NANOGPT_WEEKLY,
    KIND_OLLAMA_CREDITS,
    KIND_OLLAMA_REQUESTS_24H,
    KIND_OLLAMA_SESSION,
    KIND_OLLAMA_USAGE_7D,
    KIND_OLLAMA_WEEKLY,
    PLAN_CREDITS,
    PLAN_LEGACY,
    PROVIDER_NANOGPT,
    PROVIDER_OLLAMA,
)

from homeassistant.components.sensor import SensorDeviceClass, SensorStateClass  # noqa: E402


class _FakeEntry:
    unique_id = "entry_gate"


class _FakeCoordinator:
    entry = _FakeEntry()

    def __init__(self, provider: str, provider_data: dict) -> None:
        self.data = {provider: provider_data}


def _ollama_sensor(cls, kind: str, provider_data: dict):
    return cls(
        _FakeCoordinator(PROVIDER_OLLAMA, provider_data),
        provider=PROVIDER_OLLAMA,
        kind=kind,
        suggested_object_id="gate_sensor",
    )


def _nanogpt_sensor(cls, kind: str, provider_data: dict):
    return cls(
        _FakeCoordinator(PROVIDER_NANOGPT, provider_data),
        provider=PROVIDER_NANOGPT,
        kind=kind,
        suggested_object_id="gate_sensor",
    )


# --- Fake-Daten: JEDER Plantyp-Pfad, auch die bei uns latenten --------------

LEGACY_BALANCE = {
    DATA_PLAN: PLAN_LEGACY,
    DATA_BALANCE: {
        "included": {
            "session": {"remaining_percent": 77, "resets_at": "2026-11-29T10:00:00+00:00"},
            "weekly": {"remaining_percent": 0, "resets_at": "2026-11-30T00:00:00+00:00"},
        },
        "purchased": {"balance_usd": 6.421},
    },
    DATA_ERROR: None,
}

CREDITS_BALANCE = {
    DATA_PLAN: PLAN_CREDITS,
    DATA_BALANCE: {
        "included": {
            "balance_usd": 12.5,
            "allowance_usd": 15.0,
            "period": {"from": "2026-11-01T00:00:00+00:00", "until": "2026-11-30T00:00:00+00:00"},
        },
        "purchased": {"balance_usd": 0.0},
    },
    DATA_ERROR: None,
}

USAGE_24H = {
    DATA_USAGE_24H: {
        "totals": {"request_count": 59, "usage_usd": None},
        "buckets": [{"from": "2026-11-29T05:00:00Z", "requests": 12}],
    },
    DATA_ERROR: None,
}

USAGE_7D_REQUESTS = {
    DATA_USAGE_7D: {
        "totals": {"request_count": 1240, "usage_usd": None},
        "buckets": [],
    },
    DATA_ERROR: None,
}

# LATENT bei uns (Legacy-Account): der USD-Pfad von usage_7d
USAGE_7D_USD = {
    DATA_USAGE_7D: {
        "totals": {"request_count": 120, "usage_usd": 3.42},
        "buckets": [],
    },
    DATA_ERROR: None,
}

NANOGPT_USAGE = {
    DATA_USAGE: {
        "state": "active",
        "weeklyInputTokens": {"used": 9000000, "remaining": 51000000, "resetAt": None},
        "limits": {"weeklyInputTokens": 60000000},
        "dailyInputTokens": {"used": 100000, "remaining": 90000, "resetAt": "2026-11-30T00:00:00Z"},
        "period": {"currentPeriodEnd": "2026-12-22T00:00:00Z"},
        "routing": {"recommendedMode": "subscription"},
    },
    DATA_ERROR: None,
}

# Unsere Disziplin-Tabelle (strenger als HA-Minimum: monetary immer TOTAL,
# sonst überspringt der Recorder Langzeit-Statistiken für die Entity).
ALLOWED_PAIRS = {
    (None, None),
    (None, SensorStateClass.MEASUREMENT),
    (None, SensorStateClass.TOTAL),
    (None, SensorStateClass.TOTAL_INCREASING),
    (SensorDeviceClass.MONETARY, SensorStateClass.TOTAL),
}


def _assert_valid(cls_name: str, entity) -> None:
    """Aktiver Pfad + erlaubte Kombi + unit-Konsistenz bei monetary."""
    assert entity.native_value is not None, (
        f"{cls_name}: Pfad nicht aktiviert — ein Gate-Fall ohne echten State "
        "beweist nichts (unavailable-Entities werden von HA nie validiert)"
    )
    dc, sc = entity.device_class, entity.state_class
    unit = entity.native_unit_of_measurement
    assert (dc, sc) in ALLOWED_PAIRS, (
        f"{cls_name}: HA-verbotene/Disziplin-verletzende Kombination "
        f"device_class={dc} + state_class={sc}"
    )
    if dc == SensorDeviceClass.MONETARY:
        assert unit == "USD", f"{cls_name}: monetary ohne USD-Unit: {unit}"


def test_all_entity_classes_all_plan_paths_valid_combinations():
    """JEDE Sensor-Klasse × JEDES Plantyp-Fake — der kombinatorische Gate."""
    cases = [
        ("OllamaSessionUsedSensor/legacy", lambda: _ollama_sensor(
            sensor_mod.OllamaSessionUsedSensor, KIND_OLLAMA_SESSION, LEGACY_BALANCE)),
        ("OllamaWeeklyUsedSensor/legacy", lambda: _ollama_sensor(
            sensor_mod.OllamaWeeklyUsedSensor, KIND_OLLAMA_WEEKLY, LEGACY_BALANCE)),
        ("OllamaCreditsBalanceSensor/legacy", lambda: _ollama_sensor(
            sensor_mod.OllamaCreditsBalanceSensor, KIND_OLLAMA_CREDITS, LEGACY_BALANCE)),
        ("OllamaCreditsBalanceSensor/credits", lambda: _ollama_sensor(
            sensor_mod.OllamaCreditsBalanceSensor, KIND_OLLAMA_CREDITS, CREDITS_BALANCE)),
        ("OllamaRequests24hSensor", lambda: _ollama_sensor(
            sensor_mod.OllamaRequests24hSensor, KIND_OLLAMA_REQUESTS_24H, USAGE_24H)),
        ("OllamaUsage7dSensor/requests", lambda: _ollama_sensor(
            sensor_mod.OllamaUsage7dSensor, KIND_OLLAMA_USAGE_7D, USAGE_7D_REQUESTS)),
        ("OllamaUsage7dSensor/usd", lambda: _ollama_sensor(
            sensor_mod.OllamaUsage7dSensor, KIND_OLLAMA_USAGE_7D, USAGE_7D_USD)),
        ("NanogptWeeklyTokensSensor", lambda: _nanogpt_sensor(
            sensor_mod.NanogptWeeklyTokensSensor, KIND_NANOGPT_WEEKLY, NANOGPT_USAGE)),
        ("NanogptDailyTokensSensor", lambda: _nanogpt_sensor(
            sensor_mod.NanogptDailyTokensSensor, KIND_NANOGPT_DAILY, NANOGPT_USAGE)),
        ("NanogptSubscriptionSensor", lambda: _nanogpt_sensor(
            sensor_mod.NanogptSubscriptionSensor, KIND_NANOGPT_SUBSCRIPTION, NANOGPT_USAGE)),
    ]
    for name, factory in cases:
        _assert_valid(name, factory())


def test_inactive_plan_paths_are_explicitly_unavailable():
    """Latente Pfade, die bei einem Plantyp KEINEN State liefern, müssen
    sauber unavailable sein (statt kaputte Kombis zu schreiben)."""
    # Session/Weekly-Sensoren auf einem Credits-Plan: keine Prozent-Werte
    credits = _ollama_sensor(
        sensor_mod.OllamaSessionUsedSensor, KIND_OLLAMA_SESSION, CREDITS_BALANCE)
    assert credits.native_value is None and credits.available is False
    credits_weekly = _ollama_sensor(
        sensor_mod.OllamaWeeklyUsedSensor, KIND_OLLAMA_WEEKLY, CREDITS_BALANCE)
    assert credits_weekly.native_value is None and credits_weekly.available is False
