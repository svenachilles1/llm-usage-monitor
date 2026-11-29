/**
 * LLM Usage Monitor — Lovelace Card
 * Family design: Aurora / Glassmorphism (consistent with the School Schedule card family)
 *
 * - Auto-discovers its sensors (no hardcoded entity IDs): scans hass.states for
 *   the `llm_usage_monitor` marker attribute and groups by provider + kind.
 * - Works with Ollama only, NanoGPT only, or both — tiles vanish automatically.
 * - The card NEVER holds API keys: it renders sensor data only.
 * - All dynamic values are HTML/attribute-escaped.
 *
 * v1.0.6 rendering architecture — "stable tiles":
 * The card builds its tile SKELETON once per structural signature (which tiles
 * exist, which blocks are visible, error banners, title). Every regular update
 * (sensor states, the 30 s countdown timer) only WRITES values into persistent
 * element references (data-ref) with dirty guards — tile elements are never
 * replaced while the structure is unchanged. This keeps :hover states, running
 * transitions and the backdrop-filter layers perfectly stable while the pointer
 * rests on a tile (v1.0.5 rebuilt `content.innerHTML` on every tick, which
 * destroyed the tile under the pointer and pulsed its border/shadow).
 */

const LLM_USAGE_VERSION = "1.0.11";

const LLM_USAGE_I18N = {
  de: {
    title: "LLM Usage",
    session: "Session",
    weekly: "Wochenlimit",
    daily: "Tageslimit",
    requests24h: "Anfragen (24 h)",
    usage7d: "Verbrauch (7 Tage)",
    resetIn: "Reset in",
    resetNow: "Reset läuft",
    used: "genutzt",
    remaining: "übrig",
    tokens: "Token",
    requests: "Anfragen",
    topModels: "Top-Modelle (7 Tage)",
    credits: "Guthaben",
    purchasedBalance: "Gekauftes Guthaben",
    planLegacy: "Legacy-Plan",
    planCredits: "Credits-Plan",
    periodUntil: "Zeitraum bis",
    active: "Aktiv",
    inactive: "Inaktiv",
    degraded: "Gedrosselt",
    noEntities: "Keine LLM Usage Entitäten gefunden",
    noEntitiesHint: "Richte die LLM Usage Monitor Integration ein (Ollama und/oder NanoGPT API-Key).",
    errorInvalidAuth: "API-Key wurde abgelehnt — Integration prüfen.",
    errorCannotConnect: "Verbindung fehlgeschlagen — Netzwerk prüfen.",
    errorApi: "Anbieter-Fehler — wird erneut versucht.",
    errorUnknown: "Unbekannter Fehler.",
    updatedAt: "Stand",
  },
  en: {
    title: "LLM Usage",
    session: "Session",
    weekly: "Weekly limit",
    daily: "Daily limit",
    requests24h: "Requests (24 h)",
    usage7d: "Usage (7 days)",
    resetIn: "Resets in",
    resetNow: "Resetting",
    used: "used",
    remaining: "left",
    tokens: "tokens",
    requests: "requests",
    topModels: "Top models (7 days)",
    credits: "Credits",
    purchasedBalance: "Purchased balance",
    planLegacy: "Legacy plan",
    planCredits: "Credits plan",
    periodUntil: "Period until",
    active: "Active",
    inactive: "Inactive",
    degraded: "Degraded",
    noEntities: "No LLM Usage entities found",
    noEntitiesHint: "Set up the LLM Usage Monitor integration (Ollama and/or NanoGPT API key).",
    errorInvalidAuth: "API key rejected — check the integration.",
    errorCannotConnect: "Connection failed — check your network.",
    errorApi: "Provider error — retrying.",
    errorUnknown: "Unknown error.",
    updatedAt: "Updated",
  },
};

function llmUsageEscHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;").replace(/'/g, "&#39;");
}

function llmUsageEscAttr(value) {
  return llmUsageEscHtml(value);
}

function llmUsageParseTs(value) {
  if (value == null) return null;
  if (typeof value === "number") {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return isNaN(d.getTime()) ? null : d;
  }
  const s = String(value).trim();
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function llmUsageCountdown(target, t) {
  const d = llmUsageParseTs(target);
  if (!d) return null;
  let ms = d.getTime() - Date.now();
  if (ms <= 0) return t.resetNow;
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const minutes = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function llmUsageFmtBucketTime(value) {
  // Sparkline tooltips show the bucket start in the BROWSER's local time —
  // the raw API value is an ISO-UTC string that means nothing to a user.
  const d = llmUsageParseTs(value);
  if (!d) return String(value == null ? "" : value);
  return d.toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function llmUsageFmtTokens(value) {
  const n = Number(value);
  if (!isFinite(n)) return "–";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return String(Math.round(n));
}

function llmUsageFmtUsd(value) {
  const n = Number(value);
  if (!isFinite(n)) return "–";
  // Currency standard: always two decimals — the historical "show four under
  // $10" rule surfaced as soon as the balance dropped below ten dollars and
  // reads like a rendering bug rather than extra precision.
  return "$" + n.toFixed(2);
}

function llmUsageRingColor(percent, amberAt, redAt) {
  if (percent == null) return "var(--llm-muted)";
  if (percent >= redAt) return "var(--llm-red)";
  if (percent >= amberAt) return "var(--llm-amber)";
  return "var(--llm-green)";
}

function llmUsageIsLight(hass) {
  // HA exposes the active mode as hass.themes.darkMode; when it is absent
  // (very old frontends) the card keeps its dark-family default.
  return !!(hass && hass.themes && hass.themes.darkMode === false);
}

function llmUsagePurchasedBalance(credits, weekly) {
  // Credit plans carry purchased_balance_usd on the credits sensor, legacy
  // plans on the weekly sensor — take whichever sensor is available.
  const sources = [];
  if (credits && credits.state !== "unavailable") sources.push(credits.attributes || {});
  if (weekly && weekly.state !== "unavailable") sources.push(weekly.attributes || {});
  for (const a of sources) {
    const n = Number(a.purchased_balance_usd);
    if (isFinite(n)) return n;
  }
  return null;
}

// --- Pure discovery helper (also used by the node test suite) ---
function llmUsageDiscover(states) {
  const found = { ollama: {}, nanogpt: {} };
  if (!states) return found;
  for (const entityId of Object.keys(states)) {
    const st = states[entityId];
    const attrs = st && st.attributes ? st.attributes : {};
    if (attrs.llm_usage_monitor !== true) continue;
    const provider = attrs.llm_usage_provider;
    const kind = attrs.llm_usage_kind;
    if (provider === "ollama" || provider === "nanogpt") {
      found[provider][kind] = st;
    }
  }
  return found;
}

class LlmUsageCard extends HTMLElement {
  static getStubConfig() {
    return {};
  }

  static getConfigElement() {
    const el = document.createElement("llm-usage-card-editor");
    return el;
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = {};
    this._timer = null;
    this._dom = null;
    this._refs = null;
    this._sig = null;
    this._visListener = null;
  }

  setConfig(config) {
    this._config = config ? Object.assign({}, config) : {};
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 4;
  }

  connectedCallback() {
    // Keep reset countdowns ticking even between state updates. Background
    // tabs skip their ticks (document.hidden) and catch up on the next
    // visibility change — dashboard tabs left open stop painting in the dark.
    if (!this._timer) {
      this._timer = setInterval(() => {
        if (!document.hidden) this._render();
      }, 30000);
    }
    if (!this._visListener) {
      this._visListener = () => {
        if (!document.hidden) this._render();
      };
      document.addEventListener("visibilitychange", this._visListener);
    }
  }

  disconnectedCallback() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (this._visListener) {
      document.removeEventListener("visibilitychange", this._visListener);
      this._visListener = null;
    }
  }

  _num(value) {
    const n = Number(value);
    return isFinite(n) ? n : null;
  }

  // --- Dirty-guarded value writers: identical values never touch the DOM. ---
  _txt(refName, text) {
    const el = this._refs && this._refs[refName];
    if (!el || el.__lastTxt === text) return;
    el.__lastTxt = text;
    el.textContent = text;
  }

  _html(refName, html) {
    const el = this._refs && this._refs[refName];
    if (!el || el.__lastHtml === html) return;
    el.__lastHtml = html;
    el.innerHTML = html;
  }

  _visible(refName, visible) {
    const el = this._refs && this._refs[refName];
    if (!el) return;
    // hidden is a BOOLEAN attribute — hidden="" still hides the element.
    // Remove the attribute to show, set it to hide.
    if (visible) {
      el.removeAttribute("hidden");
    } else {
      el.setAttribute("hidden", "hidden");
    }
  }

  _setRing(refName, percent) {
    const el = this._refs && this._refs[refName];
    if (!el) return;
    const p = percent == null ? 0 : Math.max(0, Math.min(100, percent));
    const color = llmUsageRingColor(percent, this._config.amber_threshold || 50, this._config.red_threshold || 80);
    const sig = p + "|" + color;
    if (el.__lastRing === sig) return;
    el.__lastRing = sig;
    el.style.setProperty("--p", String(p));
    el.style.setProperty("--ring", color);
  }

  // ---------------------------------------------------------------------
  // Structure builders — run only when the structural signature changes.
  // ---------------------------------------------------------------------
  _ringShell(refBase, subLabel) {
    return `
      <div class="ring" data-ref="${refBase}-ring">
        <div class="ring-inner">
          <div class="ring-value" data-ref="${refBase}-val">–</div>
          ${subLabel ? `<div class="ring-sub">${llmUsageEscHtml(subLabel)}</div>` : ""}
        </div>
      </div>`;
  }

  _errorBanner(t, code) {
    const map = {
      invalid_auth: t.errorInvalidAuth,
      cannot_connect: t.errorCannotConnect,
      api_error: t.errorApi,
      unknown_error: t.errorUnknown,
    };
    const text = map[code] || t.errorUnknown;
    return `<div class="banner banner-error"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>${llmUsageEscHtml(text)}</span></div>`;
  }

  _ollamaStructure(T, s) {
    const planBadge = s.hasLegacy ? T.planLegacy : T.planCredits;
    let rings = "";
    if (s.sess) {
      rings += `
        <div class="ring-block">
          ${this._ringShell("o-sess", T.session)}
          <div class="ring-meta" data-ref="o-sess-meta"></div>
        </div>`;
    }
    if (s.week) {
      rings += `
        <div class="ring-block">
          ${this._ringShell("o-week", T.weekly)}
          <div class="ring-meta" data-ref="o-week-meta"></div>
        </div>`;
    }

    let creditsBlock = "";
    if (s.cred) {
      creditsBlock = `
        <div class="credits">
          <div class="credits-head">
            <span>${llmUsageEscHtml(T.credits)}</span>
            <b data-ref="o-cred-val"></b>
          </div>
          <div class="bar"><div class="bar-fill" data-ref="o-cred-bar"></div></div>
          <div class="ring-meta" data-ref="o-cred-period" hidden></div>
        </div>`;
    }

    let statsBlock = `
      <div class="stat-row" data-ref="o-purchased-row" hidden>
        <div class="stat-label">${llmUsageEscHtml(T.purchasedBalance)}</div>
        <div class="stat-value" data-ref="o-purchased-val"></div>
      </div>`;
    if (s.reqs) {
      statsBlock += `
        <div class="stat-row">
          <div class="stat-label">${llmUsageEscHtml(T.requests24h)}</div>
          <div class="stat-value" data-ref="o-req-val"></div>
        </div>
        <div class="sparkline" data-ref="o-spark" style="--spark:var(--llm-spark-1)"></div>`;
    }
    if (s.usg7) {
      statsBlock += `
        <div class="stat-row">
          <div class="stat-label">${llmUsageEscHtml(T.usage7d)}</div>
          <div class="stat-value" data-ref="o-usg7-val"></div>
        </div>
        <div class="stat-sub" data-ref="o-usg7-models" hidden></div>`;
    }

    return `
      <div class="tile">
        <div class="tile-head">
          <div class="tile-title"><ha-icon icon="mdi:robot-outline"></ha-icon><span>${llmUsageEscHtml("Ollama")}</span></div>
          <div class="badge">${llmUsageEscHtml(planBadge)}</div>
        </div>
        ${s.error ? this._errorBanner(T, s.error) : ""}
        ${rings ? `<div class="ring-row">${rings}</div>` : ""}
        ${creditsBlock}
        ${statsBlock}
      </div>`;
  }

  _nanogptStructure(T, s) {
    let rings = "";
    if (s.ngWeek) {
      rings += `
        <div class="ring-block">
          ${this._ringShell("n-week", T.weekly)}
          <div class="ring-meta" data-ref="n-week-quote"></div>
          <div class="ring-meta" data-ref="n-week-meta"></div>
          ${s.degraded ? `<div class="banner banner-warn"><ha-icon icon="mdi:speedometer-slow"></ha-icon><span>${llmUsageEscHtml(T.degraded)}</span></div>` : ""}
        </div>`;
    }
    if (s.ngDaily) {
      rings += `
        <div class="ring-block">
          ${this._ringShell("n-day", T.daily)}
          <div class="ring-meta" data-ref="n-day-meta"></div>
        </div>`;
    }

    const badges = s.sub
      ? `<div class="tile-badges"><div class="badge" data-ref="n-sub-badge"></div></div>`
      : "";

    return `
      <div class="tile">
        <div class="tile-head">
          <div class="tile-title"><ha-icon icon="mdi:atom"></ha-icon><span>${llmUsageEscHtml("NanoGPT")}</span></div>
          ${badges}
        </div>
        ${s.error ? this._errorBanner(T, s.error) : ""}
        ${rings ? `<div class="ring-row ring-row-center">${rings}</div>` : ""}
        <div class="tile-foot" data-ref="n-sub-foot" hidden></div>
      </div>`;
  }

  _buildBody(T, s) {
    let body = "";
    if (!s.hasOllama && !s.hasNanogpt) {
      body = `
        <div class="tile tile-empty">
          <ha-icon icon="mdi:chart-donut" class="empty-icon"></ha-icon>
          <div class="empty-text">${llmUsageEscHtml(T.noEntities)}</div>
          <div class="empty-hint">${llmUsageEscHtml(T.noEntitiesHint)}</div>
        </div>`;
    } else {
      let tiles = "";
      if (s.hasOllama) tiles += this._ollamaStructure(T, s);
      if (s.hasNanogpt) tiles += this._nanogptStructure(T, s);
      body = `<div class="grid">${tiles}</div>`;
    }
    this._dom.content.innerHTML = `
          <div class="header">
            <h1 class="title">${llmUsageEscHtml(s.title)}</h1>
          </div>
          ${body}`;
    // Capture every value-carrying element once — later renders only write.
    const refs = {};
    this.shadowRoot.querySelectorAll("[data-ref]").forEach((el) => {
      refs[el.getAttribute("data-ref")] = el;
      el.__lastTxt = undefined;
      el.__lastHtml = undefined;
      el.__lastRing = undefined;
      el.removeAttribute("data-ref");
    });
    this._refs = refs;
  }

  // ---------------------------------------------------------------------
  // Value updates — run on every render, but only touch changed values.
  // ---------------------------------------------------------------------
  _sparklineHtml(buckets, colorVar) {
    if (!buckets || !buckets.length) return "";
    const values = buckets.map((b) => this._num(b.requests != null ? b.requests : b.usd));
    const max = Math.max.apply(null, values);
    return buckets.map((b, i) => {
      const v = values[i] == null ? 0 : values[i];
      const h = max > 0 ? Math.round((v / max) * 100) : 0;
      return `<div class="spark-bar" title="${llmUsageEscAttr(llmUsageFmtBucketTime(b.from))}: ${llmUsageEscAttr(v)}" style="height:${Math.max(h, 2)}%;"></div>`;
    }).join("");
  }

  _applyValues(T, ollama, nanogpt, s) {
    // ---- Ollama: session + weekly rings ----
    if (s.sess) {
      const session = ollama.ollama_session;
      const a = session.attributes || {};
      const p = this._num(session.state);
      this._setRing("o-sess-ring", p);
      this._txt("o-sess-val", p != null ? p + "%" : "–");
      const cd = llmUsageCountdown(a.resets_at, T);
      this._html("o-sess-meta", cd ? `${llmUsageEscHtml(T.resetIn)} <b>${llmUsageEscHtml(cd)}</b>` : "");
    }
    if (s.week) {
      const weekly = ollama.ollama_weekly;
      const a = weekly.attributes || {};
      const p = this._num(weekly.state);
      this._setRing("o-week-ring", p);
      this._txt("o-week-val", p != null ? p + "%" : "–");
      const cd = llmUsageCountdown(a.resets_at, T);
      this._html("o-week-meta", cd ? `${llmUsageEscHtml(T.resetIn)} <b>${llmUsageEscHtml(cd)}</b>` : "");
    }

    // ---- Ollama: credits block (credit plans) ----
    if (s.cred) {
      const credits = ollama.ollama_credits;
      const a = credits.attributes || {};
      const bal = this._num(credits.state);
      const allowance = this._num(a.allowance_usd);
      const balHtml = llmUsageEscHtml(llmUsageFmtUsd(bal)) +
        (allowance ? ` <small>/ ${llmUsageEscHtml(llmUsageFmtUsd(allowance))}</small>` : "");
      this._html("o-cred-val", balHtml);
      const pct = allowance && bal != null && allowance > 0
        ? Math.max(0, Math.min(100, (1 - bal / allowance) * 100)) : null;
      const bar = this._refs && this._refs["o-cred-bar"];
      if (bar) {
        const width = pct == null ? 0 : pct;
        const color = llmUsageRingColor(pct, this._config.amber_threshold || 50, this._config.red_threshold || 80);
        const barSig = width + "|" + color;
        if (bar.__lastHtml !== barSig) {
          bar.__lastHtml = barSig;
          bar.style.setProperty("width", width + "%");
          bar.style.setProperty("background", color);
        }
      }
      const period = llmUsageCountdown(a.period_until, T);
      this._visible("o-cred-period", !!a.period_until);
      this._html("o-cred-period", `${llmUsageEscHtml(T.periodUntil)}: <b>${llmUsageEscHtml(period || "–")}</b>`);
    }

    // ---- Ollama: purchased balance (hidden when absent) ----
    const purchased = llmUsagePurchasedBalance(ollama.ollama_credits, ollama.ollama_weekly);
    this._visible("o-purchased-row", purchased != null);
    if (purchased != null) this._txt("o-purchased-val", llmUsageFmtUsd(purchased));

    // ---- Ollama: requests 24h + sparkline ----
    if (s.reqs) {
      const requests = ollama.ollama_requests_24h;
      const a = requests.attributes || {};
      const usdSuffix = a.usage_usd != null ? " · " + llmUsageEscHtml(llmUsageFmtUsd(a.usage_usd)) : "";
      this._html("o-req-val", `${llmUsageEscHtml(requests.state)} ${llmUsageEscHtml(T.requests)}${usdSuffix}`);
      const buckets = Array.isArray(a.buckets) ? a.buckets : [];
      const spark = this._refs && this._refs["o-spark"];
      if (spark) {
        const barsSig = JSON.stringify(buckets);
        if (spark.__lastHtml !== barsSig) {
          spark.__lastHtml = barsSig;
          spark.innerHTML = this._sparklineHtml(buckets, "var(--llm-spark-1)");
        }
      }
    }

    // ---- Ollama: usage 7d + top models ----
    if (s.usg7) {
      const usage7d = ollama.ollama_usage_7d;
      const a = usage7d.attributes || {};
      const isUsd = a.unit_of_measurement === "USD";
      const valueHtml = isUsd
        ? llmUsageEscHtml(llmUsageFmtUsd(usage7d.state))
        : llmUsageEscHtml(usage7d.state) + " " + llmUsageEscHtml(T.requests);
      const usdExtra = isUsd
        ? ` · ${llmUsageEscHtml(a.request_count != null ? a.request_count : "–")} ${llmUsageEscHtml(T.requests)}` : "";
      this._html("o-usg7-val", valueHtml + usdExtra);
      const models = Array.isArray(a.top_models) ? a.top_models : [];
      const modelsHtml = models.length
        ? `${llmUsageEscHtml(T.topModels)}: ` + models.slice(0, 3).map((m) => llmUsageEscHtml(m.model || "?")).join(" · ")
        : "";
      this._visible("o-usg7-models", !!modelsHtml);
      this._html("o-usg7-models", modelsHtml);
    }

    // ---- NanoGPT: weekly + daily rings ----
    if (s.ngWeek) {
      const weekly = nanogpt.nanogpt_weekly;
      const a = weekly.attributes || {};
      const pct = this._num(a.percent_used);
      const limit = this._num(a.limit);
      const used = this._num(weekly.state);
      this._setRing("n-week-ring", pct);
      this._txt("n-week-val", pct != null ? Math.round(pct) + "%" : "–");
      const quoteHtml = used != null
        ? `${llmUsageFmtTokens(used)} / ${llmUsageEscHtml(limit != null ? llmUsageFmtTokens(limit) : "∞")} ${llmUsageEscHtml(T.tokens)}`
        : "";
      this._html("n-week-quote", quoteHtml);
      const cd = llmUsageCountdown(a.reset_at, T);
      this._html("n-week-meta", cd ? `${llmUsageEscHtml(T.resetIn)} <b>${llmUsageEscHtml(cd)}</b>` : "");
    }
    if (s.ngDaily) {
      const daily = nanogpt.nanogpt_daily;
      const a = daily.attributes || {};
      const pct = this._num(a.percent_used);
      this._setRing("n-day-ring", pct);
      this._txt("n-day-val", pct != null ? Math.round(pct) + "%" : "–");
      const cd = llmUsageCountdown(a.reset_at, T);
      this._html("n-day-meta", `${llmUsageEscHtml(T.resetIn)} <b>${llmUsageEscHtml(cd || "–")}</b>`);
    }

    // ---- NanoGPT: subscription badge + period foot ----
    if (s.sub) {
      const subscription = nanogpt.nanogpt_subscription;
      const a = subscription.attributes || {};
      const active = !!a.active;
      const badge = this._refs && this._refs["n-sub-badge"];
      if (badge) {
        const cls = active ? "badge badge-ok" : "badge badge-off";
        if (badge.className !== cls) badge.className = cls;
        this._txt("n-sub-badge", active ? T.active : T.inactive);
      }
      const period = a.period_end ? llmUsageCountdown(a.period_end, T) : null;
      this._visible("n-sub-foot", !!period);
      this._html("n-sub-foot", period ? `${llmUsageEscHtml(T.periodUntil)}: <b>${llmUsageEscHtml(period)}</b>` : "");
    }
  }

  _render() {
    const lang = this._hass && this._hass.locale && this._hass.locale.language
      ? String(this._hass.locale.language).slice(0, 2).toLowerCase() : "en";
    const T = LLM_USAGE_I18N[lang] || LLM_USAGE_I18N.en;

    const states = this._hass ? this._hass.states : null;
    const cfg = this._config || {};
    const discovered = llmUsageDiscover(states);

    // Optional explicit entity overrides (power users) — validated against markers.
    function pick(provider, overrideKey) {
      if (cfg.entities && cfg.entities[overrideKey] && states && states[cfg.entities[overrideKey]]) {
        const st = states[cfg.entities[overrideKey]];
        const attrs = st.attributes || {};
        if (attrs.llm_usage_monitor === true && attrs.llm_usage_provider === provider) {
          const merged = Object.assign({}, discovered[provider]);
          merged[attrs.llm_usage_kind] = st;
          return merged;
        }
      }
      return discovered[provider];
    }

    const ollama = pick("ollama", "ollama");
    const nanogpt = pick("nanogpt", "nanogpt");

    // Per-provider error: take it from any discovered entity of that provider.
    function providerError(provider) {
      const kinds = Object.keys(discovered[provider] || {});
      for (const kind of kinds) {
        const st = discovered[provider][kind];
        const err = st && st.attributes ? st.attributes.error : null;
        if (err) return String(err);
      }
      return null;
    }

    const ollamaError = providerError("ollama");
    const nanogptError = providerError("nanogpt");

    const avail = (st) => !!(st && st.state !== "unavailable");
    // Legacy plans surface their purchased balance on the credits sensor
    // (no allowance, no period) — the credits progress block stays a
    // credit-plan feature; legacy shows the purchased-balance stat row.
    const creditsPlan = avail(ollama.ollama_credits) &&
      ((ollama.ollama_credits.attributes || {}).balance_source !== "purchased_balance");
    const s = {
      title: cfg.title != null ? String(cfg.title) : T.title,
      hasOllama: Object.keys(ollama).length > 0,
      hasNanogpt: Object.keys(nanogpt).length > 0,
      error: ollamaError,
      ngError: nanogptError,
      sess: avail(ollama.ollama_session),
      week: avail(ollama.ollama_weekly),
      cred: creditsPlan,
      reqs: avail(ollama.ollama_requests_24h),
      usg7: avail(ollama.ollama_usage_7d),
      ngWeek: avail(nanogpt.nanogpt_weekly),
      ngDaily: avail(nanogpt.nanogpt_daily),
      sub: avail(nanogpt.nanogpt_subscription),
    };
    s.hasLegacy = s.sess || s.week;
    s.degraded = !!(s.ngWeek && nanogpt.nanogpt_weekly.attributes && nanogpt.nanogpt_weekly.attributes.degraded);

    // Build the skeleton ONCE: the aurora background (with its llm-drift
    // animation) survives every re-render — state updates, config edits and
    // the 30 s countdown timer only refresh the content layer, so the blobs
    // never restart and the border glow stays visually stable.
    if (!this._dom) {
      this.shadowRoot.innerHTML = `
        <style>${this._styles()}</style>
        <ha-card class="aurora">
          <div class="aurora-bg"><div class="blob blob-1"></div><div class="blob blob-2"></div><div class="blob blob-3"></div></div>
          <div class="card-content"></div>
        </ha-card>`;
      this._dom = {
        content: this.shadowRoot.querySelector(".card-content"),
      };
    }

    const lightClass = "card-content" + (llmUsageIsLight(this._hass) ? " light" : "");
    if (this._dom.content.className !== lightClass) {
      this._dom.content.className = lightClass;
    }

    // Structural signature: tiles present, blocks visible, banners, title.
    // ONLY a signature change rebuilds the skeleton — every regular update
    // writes values into the persistent tiles instead (hover-safe).
    const sig = JSON.stringify([
      s.title, s.hasOllama, s.hasNanogpt, s.error, s.ngError,
      s.sess, s.week, s.cred, s.reqs, s.usg7,
      s.ngWeek, s.ngDaily, s.degraded, s.sub, lang,
    ]);
    if (sig !== this._sig) {
      this._buildBody(T, s);
      this._sig = sig;
    }
    this._applyValues(T, ollama, nanogpt, s);
  }

  _styles() {
    return `
      :host {
        display: block;
        --llm-green: #22c55e;
        --llm-amber: #f59e0b;
        --llm-red: #ef4444;
        --llm-muted: rgba(255,255,255,.28);
        --llm-spark-1: #38bdf8;
        --llm-spark-2: #a78bfa;
      }
      ha-card { display: block; border-radius: var(--ha-card-border-radius, 20px); overflow: hidden; position: relative; background: transparent; border: none; container-type: inline-size; }
      * { box-sizing: border-box; }

      .aurora { position: relative; }
      .aurora-bg { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
      .blob { position: absolute; border-radius: 50%; filter: blur(48px); opacity: .45; will-change: transform; animation: llm-drift 22s ease-in-out infinite alternate; }
      .blob-1 { width: clamp(120px, 50cqw, 240px); height: clamp(120px, 50cqw, 240px); background: #6366f1; top: -60px; left: -40px; }
      .blob-2 { width: clamp(130px, 54cqw, 260px); height: clamp(130px, 54cqw, 260px); background: #06b6d4; bottom: -80px; right: -60px; animation-delay: -7s; }
      .blob-3 { width: clamp(100px, 42cqw, 200px); height: clamp(100px, 42cqw, 200px); background: #a855f7; top: 30%; right: 25%; animation-delay: -14s; }
      @keyframes llm-drift {
        0% { transform: translate(0, 0) scale(1); }
        50% { transform: translate(24px, -18px) scale(1.12); }
        100% { transform: translate(-18px, 22px) scale(.94); }
      }

      .card-content { position: relative; z-index: 1; padding: clamp(12px, 3.75cqw, 18px); color: var(--primary-text-color, #e6edf3); font-size: clamp(11px, 2.92cqw, 14px); }
      .header { margin-bottom: 10px; }
      .title {
        margin: 0; font-size: 1.45em; font-weight: 800; letter-spacing: .01em;
        background: linear-gradient(135deg, #7dd3fc, #a855f7 55%, #f472b6);
        -webkit-background-clip: text; background-clip: text;
        -webkit-text-fill-color: transparent; color: transparent;
      }

      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr)); gap: clamp(8px, 2.9cqw, 14px); }

      .tile {
        background: rgba(255,255,255,.09);
        border: 1px solid rgba(255,255,255,.16);
        border-radius: 18px; padding: clamp(10px, 2.9cqw, 14px);
        backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
        box-shadow: 0 8px 24px rgba(0,0,0,.18);
        display: flex; flex-direction: column; gap: 10px;
      }
      .tile { transition: border-color .2s ease, box-shadow .2s ease; }
      .tile:hover { border-color: rgba(255,255,255,.34); box-shadow: 0 10px 28px rgba(0,0,0,.26); }

      .tile-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .tile-title { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 1.05em; }
      .tile-badges { display: flex; gap: 6px; }
      .badge {
        font-size: .72em; font-weight: 700; padding: 4px 10px; border-radius: 999px;
        background: rgba(125,211,252,.18); border: 1px solid rgba(125,211,252,.35); color: var(--primary-text-color);
        white-space: nowrap;
      }
      .badge-ok { background: rgba(74,222,128,.18); border-color: rgba(74,222,128,.4); }
      .badge-off { background: rgba(248,113,113,.15); border-color: rgba(248,113,113,.4); }

      .ring-row { display: flex; flex-wrap: wrap; gap: clamp(10px, 3.3cqw, 16px); justify-content: center; }
      .ring-row-center { flex: 1 1 auto; align-items: center; }
      .ring-block { display: flex; flex-direction: column; align-items: center; gap: 6px; flex: 1 1 auto; min-width: 0; }
      .ring {
        width: clamp(56px, 21.6cqw, 104px); height: clamp(56px, 21.6cqw, 104px); border-radius: 50%; position: relative;
        background: conic-gradient(var(--ring) calc(var(--p) * 1%), rgba(255,255,255,.10) 0);
        display: flex; align-items: center; justify-content: center;
        transition: background .4s ease;
      }
      .ring::before {
        content: ""; position: absolute; inset: 8.7%; border-radius: 50%;
        background: rgba(15,18,30,.88);
      }
      .ring-inner { position: relative; z-index: 1; text-align: center; line-height: 1.15; }
      .ring-value { font-size: 1.5em; font-weight: 800; color: #f8fafc; }
      .ring-sub { font-size: .7em; margin-top: 2px; color: rgba(248,250,252,.82); }
      .ring-meta { font-size: .8em; opacity: .9; text-align: center; }
      .ring-meta b { font-weight: 700; }

      .credits { display: flex; flex-direction: column; gap: 6px; }
      .credits-head { display: flex; justify-content: space-between; align-items: baseline; font-size: .9em; }
      .bar { height: 10px; border-radius: 999px; background: rgba(255,255,255,.12); overflow: hidden; }
      .bar-fill { height: 100%; border-radius: 999px; transition: width .4s ease; }

      [hidden] { display: none !important; }
      .stat-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: .85em; }
      .stat-label { opacity: .8; }
      .stat-value { font-weight: 700; text-align: right; }
      .stat-sub { font-size: .72em; opacity: .7; }

      .sparkline {
        display: flex; align-items: flex-end; gap: 2px; height: clamp(26px, 9.2cqw, 44px);
        padding: 4px; border-radius: 10px; background: rgba(255,255,255,.06);
      }
      .spark-bar { flex: 1 1 auto; max-width: 12px; border-radius: 3px 3px 0 0; background: var(--spark); opacity: .9; min-height: 2px; }
      .spark-bar:hover { opacity: 1; }

      .banner {
        display: flex; align-items: center; gap: 8px; font-size: .8em;
        border-radius: 10px; padding: 8px 10px;
      }
      .banner-error { background: rgba(248,113,113,.16); border: 1px solid rgba(248,113,113,.38); }
      .banner-warn { background: rgba(251,191,36,.14); border: 1px solid rgba(251,191,36,.36); }

      .tile-empty { align-items: center; text-align: center; padding: 26px 18px; gap: 8px; }
      .empty-icon { --mdc-icon-size: 34px; opacity: .65; }
      .empty-text { font-weight: 700; }
      .empty-hint { font-size: .8em; opacity: .75; }

      .tile-foot { font-size: .8em; opacity: .9; }

      /* ---- Light theme (HA light mode): dark glass tint + light ring disc
             with dark percent text — keeps every value readable. ---- */
      .card-content.light { --llm-muted: rgba(15,18,30,.25); --llm-spark-1: #0284c7; }
      .card-content.light .tile {
        background: rgba(15,18,30,.05);
        border-color: rgba(15,18,30,.14);
        box-shadow: 0 8px 24px rgba(15,23,42,.10);
      }
      .card-content.light .tile:hover { border-color: rgba(15,18,30,.32); box-shadow: 0 10px 28px rgba(15,23,42,.16); }
      .card-content.light .title {
        background: linear-gradient(135deg, #0284c7, #9333ea 55%, #db2777);
        -webkit-background-clip: text; background-clip: text;
      }
      .card-content.light .ring { background: conic-gradient(var(--ring) calc(var(--p) * 1%), rgba(15,18,30,.14) 0); }
      .card-content.light .ring::before { background: rgba(248,250,252,.94); }
      .card-content.light .ring-value { color: #0f172a; }
      .card-content.light .ring-sub { color: rgba(15,23,42,.72); }
      .card-content.light .ring-meta { opacity: 1; }
      .card-content.light .sparkline { background: rgba(15,18,30,.06); }
      .card-content.light .bar { background: rgba(15,18,30,.12); }

      @media (max-width: 480px) {
        .grid { grid-template-columns: 1fr; }
      }
    `;
  }
}

class LlmUsageCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
  }

  setConfig(config) {
    // Fokus-Diebstahl-Guard: re-render nur einmal, danach nur Werte pflegen.
    this._config = config ? Object.assign({}, config) : {};
    this._render();
  }

  _changed(ev) {
    ev.stopPropagation();
    const value = ev.target.value;
    const key = ev.target.getAttribute("data-key");
    if (!key) return;
    const cfg = Object.assign({}, this._config);
    if (key === "title") {
      if (value && value.trim()) cfg.title = value.trim();
      else delete cfg.title;
    } else if (key === "ollama" || key === "nanogpt") {
      if (value && value.trim()) {
        cfg.entities = Object.assign({}, cfg.entities);
        cfg.entities[key] = value.trim();
      } else if (cfg.entities) {
        cfg.entities = Object.assign({}, cfg.entities);
        delete cfg.entities[key];
        if (!Object.keys(cfg.entities).length) delete cfg.entities;
      }
    }
    this._config = cfg;
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: cfg },
        bubbles: true,
        composed: true,
      })
    );
  }

  _render() {
    if (this._shadow) return;
    this._shadow = true;
    const cfg = this._config;
    const esc = llmUsageEscAttr;
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; padding: 12px; }
        .field { margin-bottom: 12px; display: flex; flex-direction: column; gap: 4px; }
        label { font-size: .85em; font-weight: 600; }
        input {
          padding: 8px; border-radius: 8px; border: 1px solid var(--input-border-color, #ccc);
          background: var(--input-background-color, inherit); color: var(--primary-text-color, inherit);
          font-size: .95em;
        }
      </style>
      <div class="field">
        <label for="title">Title (optional)</label>
        <input id="title" data-key="title" value="${esc(cfg.title || "")}" placeholder="LLM Usage">
      </div>
      <div class="field">
        <label for="ollama">Ollama sensor entity override (optional)</label>
        <input id="ollama" data-key="ollama" value="${esc((cfg.entities && cfg.entities.ollama) || "")}" placeholder="sensor.ollama_session_used">
      </div>
      <div class="field">
        <label for="nanogpt">NanoGPT sensor entity override (optional)</label>
        <input id="nanogpt" data-key="nanogpt" value="${esc((cfg.entities && cfg.entities.nanogpt) || "")}" placeholder="sensor.nanogpt_weekly_tokens_used">
      </div>`;
    this.shadowRoot.querySelectorAll("input").forEach((input) => {
      input.addEventListener("input", (ev) => this._changed(ev));
    });
  }
}

// Guard against double registration (HMR, partial reloads; node test harness)
if (typeof customElements !== "undefined" && !customElements.get("llm-usage-card")) {
  customElements.define("llm-usage-card", LlmUsageCard);
}
if (typeof customElements !== "undefined" && !customElements.get("llm-usage-card-editor")) {
  customElements.define("llm-usage-card-editor", LlmUsageCardEditor);
}

// Expose pure logic for the node-based test suite (no DOM required).
if (typeof module !== "undefined" && module.exports != null) {
  module.exports = {
    llmUsageEscHtml,
    llmUsageEscAttr,
    llmUsageParseTs,
    llmUsageCountdown,
    llmUsageFmtBucketTime,
    llmUsageFmtTokens,
    llmUsageFmtUsd,
    llmUsageRingColor,
    llmUsageDiscover,
    llmUsageIsLight,
    llmUsagePurchasedBalance,
    LLM_USAGE_I18N,
    LLM_USAGE_VERSION,
  };
} else if (typeof window !== "undefined") {
  window.LlmUsageCardLogic = {
    llmUsageEscHtml,
    llmUsageEscAttr,
    llmUsageParseTs,
    llmUsageCountdown,
    llmUsageFmtBucketTime,
    llmUsageFmtTokens,
    llmUsageFmtUsd,
    llmUsageRingColor,
    llmUsageDiscover,
    llmUsageIsLight,
    llmUsagePurchasedBalance,
    LLM_USAGE_I18N,
    LLM_USAGE_VERSION,
  };
}

if (typeof window !== "undefined") {
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "llm-usage-card",
    name: "LLM Usage Card",
    description: "Ollama cloud and NanoGPT subscription usage limits — session, weekly and credits at a glance.",
    preview: true,
  });
}
