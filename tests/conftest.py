"""Pytest bootstrap: stub the heavy deps so the pure logic tests run anywhere.

Importing ``custom_components.llm_usage_monitor.api`` triggers the package
``__init__`` — which imports homeassistant modules and (without HA installed)
fails. This conftest registers minimal stubs for every transitive import so
the test suite runs in bare environments and in CI (where hassfest validates
the full integration separately).
"""

from __future__ import annotations

import sys
import types


def _ensure_module(name: str) -> types.ModuleType:
    if name in sys.modules:
        return sys.modules[name]
    mod = types.ModuleType(name)
    sys.modules[name] = mod
    return mod


class _SubscriptableType(type):
    """Metaclass so stubbed generic classes accept ``Stub[int]``.

    __getitem__ is the canonical metaclass subscript route: it binds to the
    subscripted class itself. (The previous __class_getitem__ variant bound
    to the metaclass instead, silently putting the metaclass into the MRO of
    every CoordinatorEntity-derived class — entity instantiation only worked
    by accident because no test ever instantiated one.)
    """

    def __getitem__(cls, item):  # noqa: ANN001
        return cls


def _identity(value):
    return value


# --- aiohttp ---------------------------------------------------------------
try:  # pragma: no cover - aiohttp is normally installed
    import aiohttp  # noqa: F401
except ImportError:  # pragma: no cover
    aiohttp_mod = _ensure_module("aiohttp")

    class _ClientSession(metaclass=_SubscriptableType):
        pass

    class _ClientTimeout(metaclass=_SubscriptableType):
        def __init__(self, total=None):
            self.total = total

    class _ClientError(Exception):
        pass

    aiohttp_mod.ClientSession = _ClientSession
    aiohttp_mod.ClientTimeout = _ClientTimeout
    aiohttp_mod.ClientError = _ClientError

# --- voluptuous (only needed when config_flow is imported by a test) --------
if "voluptuous" not in sys.modules:  # pragma: no cover
    vol_mod = _ensure_module("voluptuous")

    class _Schema(dict):  # minimal stand-in — tests never evaluate schemas
        def __init__(self, value=None):
            super().__init__()
            self.value = value

    vol_mod.Schema = _Schema
    vol_mod.Required = _identity
    vol_mod.Optional = _identity
    vol_mod.All = _identity
    vol_mod.Coerce = _identity
    vol_mod.In = _identity
    vol_mod.Range = _identity
    vol_vol = _ensure_module("voluptuous.vol")  # internal module used by HA
    vol_vol.All = _identity

# --- homeassistant ---------------------------------------------------------
if "homeassistant" not in sys.modules:  # pragma: no cover
    ha = _ensure_module("homeassistant")
    ha.__path__ = []  # behave like a package for submodule imports

    ha_const = _ensure_module("homeassistant.const")
    ha_const.Platform = _SubscriptableType("Platform", (), {"SENSOR": "sensor"})
    ha.const = ha_const

    _ensure_module("homeassistant.config_entries").ConfigEntry = type(
        "ConfigEntry", (), {}
    )
    ce_mod = sys.modules["homeassistant.config_entries"]
    # ConfigFlow accepts the `domain=` class keyword in real HA — make the stub
    # accept it too, so config_flow.py stays importable in bare environments.
    ce_mod.ConfigFlow = type("ConfigFlow", (), {
        "__init_subclass__": classmethod(lambda cls, **kwargs: None),
    })
    ce_mod.OptionsFlow = type("OptionsFlow", (), {})

    core_mod = _ensure_module("homeassistant.core")
    core_mod.HomeAssistant = type("HomeAssistant", (), {})
    core_mod.callback = _identity
    core_mod.ServiceCall = type("ServiceCall", (), {})

    _ensure_module("homeassistant.exceptions").HomeAssistantError = type(
        "HomeAssistantError", (Exception,), {}
    )

    ha_helpers = _ensure_module("homeassistant.helpers")
    dr_mod = _ensure_module("homeassistant.helpers.device_registry")
    dr_mod.DeviceEntryType = type("DeviceEntryType", (), {"SERVICE": "service"})
    dr_mod.DeviceInfo = type(
        "DeviceInfo", (), {"__init__": lambda self, **kwargs: None}
    )
    ha_helpers.device_registry = dr_mod

    ent_mod = _ensure_module("homeassistant.helpers.entity")

    class _EntityCategory:
        DIAGNOSTIC = "diagnostic"
        CONFIG = "config"

    ent_mod.EntityCategory = _EntityCategory
    ha_helpers.entity = ent_mod

    aiohttp_client_mod = _ensure_module("homeassistant.helpers.aiohttp_client")
    aiohttp_client_mod.async_get_clientsession = lambda hass: None
    ha_helpers.aiohttp_client = aiohttp_client_mod

    uc_mod = _ensure_module("homeassistant.helpers.update_coordinator")
    uc_mod.DataUpdateCoordinator = _SubscriptableType("DataUpdateCoordinator", (), {})

    def _coordinator_entity_init(self, coordinator=None, *args, **kwargs):  # noqa: ANN001
        # Mirror the real CoordinatorEntity.__init__: keep the coordinator
        # reference — sensor properties read self.coordinator.data/entry.
        self.coordinator = coordinator

    uc_mod.CoordinatorEntity = _SubscriptableType(
        "CoordinatorEntity", (), {"__init__": _coordinator_entity_init}
    )
    ha_helpers.update_coordinator = uc_mod

    _ensure_module("homeassistant.helpers.entity_platform").AddEntitiesCallback = object

    http_mod = _ensure_module("homeassistant.components.http")
    http_mod.StaticPathConfig = type("StaticPathConfig", (), {"__init__": lambda self, *a, **k: None})

    res_mod = _ensure_module("homeassistant.components.lovelace.resources")
    res_mod.ResourceStorageCollection = type("ResourceStorageCollection", (), {})

    sensor_mod = _ensure_module("homeassistant.components.sensor")
    # SensorEntity-Properties wie im echten HA: _attr_* mit None-Default —
    # der Kombinations-Gate-Test liest device_class/state_class/unit ueber
    # diese Properties auch bei Klassen, die sie nicht selbst definieren.
    sensor_mod.SensorEntity = _SubscriptableType(
        "SensorEntity",
        (),
        {
            "device_class": property(lambda self: getattr(self, "_attr_device_class", None)),
            "state_class": property(lambda self: getattr(self, "_attr_state_class", None)),
            "native_unit_of_measurement": property(
                lambda self: getattr(self, "_attr_native_unit_of_measurement", None)
            ),
        },
    )
    sensor_mod.SensorDeviceClass = type("SensorDeviceClass", (), {"MONETARY": "monetary"})
    sensor_mod.SensorStateClass = type(
        "SensorStateClass",
        (),
        {
            "MEASUREMENT": "measurement",
            "TOTAL": "total",
            "TOTAL_INCREASING": "total_increasing",
        },
    )

    _ensure_module("homeassistant.data_entry_flow").FlowResult = object
