"""Aktivierende Tests für den Options-Flow-Speicherpfad (Update-Listener).

Bug-Geschichte (v1.0.12 → v1.0.13): der Update-Listener hatte seit v1.0.0 die
falsche Signatur — ``def _options_updated(_entry)`` statt des HA-Vertrags
``async def _options_updated(hass, entry)`` (UpdateListenerType, HA
config_entries.py). Jeder Options-Speichervorgang crashte mit
``TypeError: takes 1 positional argument but 2 were given`` → HA-UI zeigte
"Unknown error occurred", Options wurden nie gespeichert. Der Pfad feuerte
unter unseren Bedingungen nie — deshalb verriegelt dieser Test ihn jetzt
WIRKLICH aktivierend (Fehler-Klassen-Gate-Regel).
"""

from __future__ import annotations

import asyncio
import inspect
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import custom_components.llm_usage_monitor as pkg  # noqa: E402

DOMAIN = "llm_usage_monitor"


class _FakeCoordinator:
    """Stands in for LLMUsageCoordinator — records the listener's effect."""

    def __init__(self, hass, entry):  # noqa: ANN001
        self.hass = hass
        self.entry = entry
        self.apply_called = False
        self.refresh_requested = False

    async def async_config_entry_first_refresh(self):
        return None

    def apply_new_interval(self):
        self.apply_called = True

    async def async_request_refresh(self):
        """Async since HA 2024.7 — a listener that does not await this
        never executes the body, so refresh_requested stays False."""
        self.refresh_requested = True


class _FakeConfigEntries:
    def __init__(self):
        self.forwarded_platforms = None

    async def async_forward_entry_setups(self, entry, platforms):  # noqa: ANN001
        self.forwarded_platforms = list(platforms)


class _FakeHass:
    def __init__(self):
        self.data: dict = {}
        self.config_entries = _FakeConfigEntries()


class _FakeEntry:
    def __init__(self):
        self.entry_id = "test_entry_id"
        self.options: dict = {"poll_interval": 120}
        self.listeners: list = []
        self.unloads: list = []

    def add_update_listener(self, listener):  # noqa: ANN001
        self.listeners.append(listener)
        return lambda: self.listeners.remove(listener)

    def async_on_unload(self, func):  # noqa: ANN001
        self.unloads.append(func)


async def _setup():
    hass = _FakeHass()
    entry = _FakeEntry()
    orig_coordinator = pkg.LLMUsageCoordinator
    orig_card_resource = pkg.async_setup_card_resource
    pkg.LLMUsageCoordinator = _FakeCoordinator
    pkg.async_setup_card_resource = lambda hass: asyncio.sleep(0)
    try:
        ok = await pkg.async_setup_entry(hass, entry)
        coordinator = hass.data[DOMAIN][entry.entry_id]
        return hass, entry, coordinator, ok
    finally:
        pkg.LLMUsageCoordinator = orig_coordinator
        pkg.async_setup_card_resource = orig_card_resource


def test_setup_registers_exactly_one_update_listener():
    hass, entry, coordinator, ok = asyncio.run(_setup())
    assert ok is True
    assert len(entry.listeners) == 1
    assert coordinator is not None


def test_listener_signature_matches_update_listener_type():
    """HA-Vertrag: listener(hass, entry) — zwei positionale Argumente."""
    _, entry, _, _ = asyncio.run(_setup())
    listener = entry.listeners[0]
    positional = [
        p
        for p in inspect.signature(listener).parameters.values()
        if p.kind
        in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    ]
    assert len(positional) == 2, (
        "UpdateListenerType = Callable[[HomeAssistant, ConfigEntry], Coroutine] — "
        "der Listener muss (hass, entry) annehmen"
    )


def test_listener_is_coroutine_function():
    """HA reicht listener(...) an async_create_task — sync-Listener crashen."""
    _, entry, _, _ = asyncio.run(_setup())
    listener = entry.listeners[0]
    assert inspect.iscoroutinefunction(listener), (
        "async_create_task(listener(hass, entry)) verlangt eine Coroutine"
    )


def test_listener_call_exactly_as_ha_does():
    """Der aktivierende Pfad: Aufruf wie _async_save_and_notify ihn macht.

    Exakt HA-Code: ``self.hass.async_create_task(listener(self.hass, entry))``
    — erst Coroutine-Erzeugung, dann Await. Mit der v1.0.12-Signatur
    (1 Argument, sync) wirft schon der Aufruf TypeError.
    """
    hass, entry, coordinator, _ = asyncio.run(_setup())
    listener = entry.listeners[0]

    coro = listener(hass, entry)  # TypeError-Klasse: 1-arg-Signatur scheitert HIER
    assert asyncio.iscoroutine(coro)
    asyncio.run(_await_and_close(coro))

    assert coordinator.apply_called, "apply_new_interval() muss laufen"
    assert coordinator.refresh_requested, "async_request_refresh() muss laufen"


async def _await_and_close(coro):  # noqa: ANN001
    await coro


def test_options_save_e2e_writes_interval():
    """E2E: Speichern im Options-Flow → Listener übernimmt neues Intervall."""
    hass, entry, coordinator, _ = asyncio.run(_setup())
    entry.options = {"poll_interval": 120}
    listener = entry.listeners[0]
    asyncio.run(listener(hass, entry))
    assert coordinator.apply_called
    assert hass.config_entries.forwarded_platforms is not None
