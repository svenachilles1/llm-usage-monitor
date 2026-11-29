"""Entity-module smoke tests: import sensor.py against the stubs and assert
the HA-2026.x entity-category discipline (Enum instance, never a string)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from custom_components.llm_usage_monitor import sensor as sensor_mod  # noqa: E402


def test_sensor_module_imports():
    assert hasattr(sensor_mod, "NanogptSubscriptionSensor")
    assert hasattr(sensor_mod, "OllamaUsage7dSensor")
    assert hasattr(sensor_mod, "async_setup_entry")


def test_entity_category_is_enum_not_string():
    """HA 2026.x registry rejects plain strings at async_get_or_create."""
    from homeassistant.helpers.entity import EntityCategory

    cat = sensor_mod.NanogptSubscriptionSensor._attr_entity_category
    assert cat is EntityCategory.DIAGNOSTIC, "entity_category must be the Enum instance"


def test_next_monday_utc_iso_shape():
    value = sensor_mod._next_monday_utc_iso()
    assert value is not None
    assert value.endswith("+00:00")
    assert "T00:00:00" in value
    from datetime import datetime

    parsed = datetime.fromisoformat(value)
    assert parsed.weekday() == 0, "must be a Monday"


def test_percent_from_quota():
    """NanoGPT live finding: percentUsed arrives as 0-1 ratio — we compute
    the percent ourselves from used/limit."""
    assert sensor_mod._percent_from_quota(9288744, 60000000) == 15.48
    assert sensor_mod._percent_from_quota(0, 60000000) == 0.0
    assert sensor_mod._percent_from_quota(100, 0) is None
    assert sensor_mod._percent_from_quota(None, 100) is None
    assert sensor_mod._percent_from_quota("garbage", 100) is None


# --- credits balance sensor: available on both plan types (v1.0.8) --------

from custom_components.llm_usage_monitor.const import (  # noqa: E402
    DATA_BALANCE,
    DATA_ERROR,
    DATA_PLAN,
    DATA_USAGE_7D,
    KIND_OLLAMA_CREDITS,
    KIND_OLLAMA_USAGE_7D,
    PLAN_CREDITS,
    PLAN_LEGACY,
    PROVIDER_OLLAMA,
)


class _FakeEntry:
    unique_id = "entry_test"


class _FakeCoordinator:
    entry = _FakeEntry()

    def __init__(self, provider_data: dict) -> None:
        self.data = {PROVIDER_OLLAMA: provider_data}


def _credits_sensor(provider_data: dict) -> sensor_mod.OllamaCreditsBalanceSensor:
    return sensor_mod.OllamaCreditsBalanceSensor(
        _FakeCoordinator(provider_data),
        provider=PROVIDER_OLLAMA,
        kind=KIND_OLLAMA_CREDITS,
        suggested_object_id="credits_balance",
    )


def _usage7d_sensor(provider_data: dict) -> sensor_mod.OllamaUsage7dSensor:
    return sensor_mod.OllamaUsage7dSensor(
        _FakeCoordinator(provider_data),
        provider=PROVIDER_OLLAMA,
        kind=KIND_OLLAMA_USAGE_7D,
        suggested_object_id="usage_7d",
    )


def test_credits_sensor_legacy_uses_purchased_balance():
    """Legacy keys carry no included.balance_usd — the sensor surfaces the
    purchased balance from the same balance response instead of staying
    unavailable forever (community backlog point, v1.0.8)."""
    sensor = _credits_sensor(
        {
            DATA_PLAN: PLAN_LEGACY,
            DATA_BALANCE: {
                "included": {
                    "session": {"remaining_percent": 77},
                    "weekly": {"remaining_percent": 0},
                },
                "purchased": {"balance_usd": 20.0},
            },
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value == 20.0
    assert sensor.available is True
    assert sensor.extra_state_attributes["balance_source"] == "purchased_balance"
    assert sensor.extra_state_attributes["purchased_balance_usd"] == 20.0
    # monetary device class demands state_class total — HA rejects measurement
    assert sensor._attr_state_class is sensor_mod.SensorStateClass.TOTAL
    # currency rendering: two decimals in the UI (raw balance has sub-cent digits)
    assert sensor._attr_suggested_display_precision == 2


def test_credits_sensor_credit_plan_uses_included_balance():
    sensor = _credits_sensor(
        {
            DATA_PLAN: PLAN_CREDITS,
            DATA_BALANCE: {
                "included": {"balance_usd": 12.5, "allowance_usd": 15.0},
                "purchased": {"balance_usd": 0.0},
            },
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value == 12.5
    assert sensor.available is True
    attrs = sensor.extra_state_attributes
    assert attrs["balance_source"] == "included_balance"
    assert attrs["percent_used"] == 16.7
    assert attrs["purchased_balance_usd"] == 0.0


def test_credits_sensor_falls_back_to_purchased_when_included_missing():
    """Robustness: a credits-plan response without a usable included balance
    still yields the purchased balance rather than unavailable."""
    sensor = _credits_sensor(
        {
            DATA_PLAN: PLAN_CREDITS,
            DATA_BALANCE: {"included": {}, "purchased": {"balance_usd": 7.25}},
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value == 7.25
    assert sensor.extra_state_attributes["balance_source"] == "purchased_balance"


def test_credits_sensor_zero_purchased_is_a_real_value():
    """0 USD is a real balance — v1.0.4 discipline: show it, don't hide it."""
    sensor = _credits_sensor(
        {
            DATA_PLAN: PLAN_LEGACY,
            DATA_BALANCE: {
                "included": {"weekly": {"remaining_percent": 0}},
                "purchased": {"balance_usd": 0.0},
            },
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value == 0.0
    assert sensor.available is True


def test_credits_sensor_unavailable_without_any_balance():
    sensor = _credits_sensor(
        {
            DATA_PLAN: PLAN_LEGACY,
            DATA_BALANCE: {"included": {"weekly": {"remaining_percent": 0}}, "purchased": {}},
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value is None
    assert sensor.available is False
    assert sensor.extra_state_attributes["balance_source"] is None


def test_usage7d_usd_path_uses_total_state_class():
    """Credit-metered plans: USD usage must pair monetary with state_class
    total — HA rejects measurement+monetary and skips statistics."""
    sensor = _usage7d_sensor(
        {
            DATA_USAGE_7D: {"totals": {"usage_usd": 3.42, "request_count": 120}},
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value == 3.42
    assert sensor.device_class is sensor_mod.SensorDeviceClass.MONETARY
    assert sensor.state_class is sensor_mod.SensorStateClass.TOTAL


def test_usage7d_requests_path_keeps_measurement_state_class():
    sensor = _usage7d_sensor(
        {
            DATA_USAGE_7D: {"totals": {"usage_usd": None, "request_count": 1240}},
            DATA_ERROR: None,
        }
    )
    assert sensor.native_value == 1240
    assert sensor.device_class is None
    assert sensor.state_class is sensor_mod.SensorStateClass.MEASUREMENT
