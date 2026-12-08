// Side-Panel: Typeform Leasing-Anfragen pruefen, anpassen & direkt ausfuehren:
// - JobRad: Kunden-/LRV-Vorabcheck + 1-Klick API-Versand + nachtraegliches Aendern / Stornieren + Live-Status
// - Alle anderen Leasingportale: Portal per Klick oeffnen + KI-Formular-Autofill + 1-Klick-Kopier-Chips

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const LOCAL_CACHE_KEY = "clayton_inquiries_backup_v1";

let state = {
  settings: null,
  inquiries: [],
  catalog: { bikes: [], accessories: [], portals: [] },
  jobradConfigured: false,
  webhookUrl: "",
  filter: "open", // "open" | "sent" | "all"
  selectedId: null,
  showTools: false,
  dirty: false,
  busyMsg: "",
  flashError: "",
  flashOk: "",
};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "value") e.value = v;
    else if (k === "checked") e.checked = Boolean(v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
  }
  return e;
}

const setChildren = (target, ...nodes) => target.replaceChildren(...nodes.flat().filter(Boolean));
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const eur = (n) => round2(n).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const fmtPrice = (n) => round2(n).toFixed(2).replace(".", ",");

function parsePrice(raw, fallback = 0) {
  const s = String(raw ?? "").trim().replace(/\s|€/g, "");
  if (!s) return fallback;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? round2(num) : fallback;
}

const normKey = (s) =>
  String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

const isJobrad = (provider) => normKey(provider) === "jobrad";

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1900);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(String(text));
    showToast(`${label ? label + " " : ""}kopiert ✓`);
  } catch {
    showToast("Kopieren fehlgeschlagen");
  }
}

document.getElementById("btn-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.getElementById("btn-refresh").addEventListener("click", () => loadAll(false, true));
document.getElementById("btn-tools").addEventListener("click", () => {
  state.showTools = !state.showTools;
  document.getElementById("btn-tools").classList.toggle("active", state.showTools);
  render();
});

async function loadSettings() {
  const local = await fetch(chrome.runtime.getURL("config.local.json")).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const stored = await chrome.storage.local.get(["serverUrl", "apiKey", "jobradClientId", "jobradClientSecret", "typeformToken"]);
  state.settings = {
    serverUrl: stored.serverUrl || local.serverUrl || "https://jobrad-xentral-webhook-production.up.railway.app",
    apiKey: stored.apiKey || local.apiKey || "",
    jobradClientId: stored.jobradClientId || local.jobradClientId || "",
    jobradClientSecret: stored.jobradClientSecret || local.jobradClientSecret || "",
    typeformToken: stored.typeformToken || local.typeformToken || "",
  };
}

async function api(path, method = "GET", body = undefined) {
  const { serverUrl, apiKey, jobradClientId, jobradClientSecret, typeformToken } = state.settings;
  const headers = { Authorization: `Bearer ${apiKey}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (jobradClientId && jobradClientSecret) {
    headers["X-Jobrad-Client-Id"] = jobradClientId;
    headers["X-Jobrad-Client-Secret"] = jobradClientSecret;
  }
  if (typeformToken) {
    headers["X-Typeform-Token"] = typeformToken;
  }
  const res = await fetch(serverUrl.replace(/\/+$/, "") + path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Serverfehler ${res.status}`);
  return data;
}

async function backupInquiriesLocally(inquiries) {
  try {
    await chrome.storage.local.set({ [LOCAL_CACHE_KEY]: inquiries.slice(0, 100) });
  } catch {
    // ignore storage quota issues
  }
}

async function loadAll(keepFlash = false, forceSync = false) {
  if (!keepFlash) {
    state.flashError = "";
    state.flashOk = "";
  }
  await loadSettings();
  if (!state.settings.serverUrl || !state.settings.apiKey) {
    setChildren(app, el("div", { class: "alert alert-warn" }, "Bitte zuerst Server-URL und API-Schlüssel über ⚙ Einstellungen hinterlegen."));
    return;
  }

  try {
    const data = await api(`/leasing/offers${forceSync ? "?force=1" : ""}`, "GET");
    state.catalog = data.catalog || { bikes: [], accessories: [], portals: [] };
    state.jobradConfigured = Boolean(data.jobradConfigured);
    state.webhookUrl = data.webhookUrl || "";
    state.inquiries = data.inquiries || [];

    // Falls Server nach Deploy leer gestartet ist, lokales Backup zuruecksynchronisieren
    const cachedWrap = await chrome.storage.local.get([LOCAL_CACHE_KEY]);
    const cached = Array.isArray(cachedWrap[LOCAL_CACHE_KEY]) ? cachedWrap[LOCAL_CACHE_KEY] : [];
    const serverIds = new Set(state.inquiries.map((i) => i.id));
    const missingOnServer = cached.filter((c) => c?.id && !serverIds.has(c.id));
    if (missingOnServer.length > 0) {
      const synced = await api("/leasing/offers/sync-local", "POST", { inquiries: missingOnServer });
      state.inquiries = synced.inquiries || state.inquiries;
    }

    await backupInquiriesLocally(state.inquiries);
    render();
  } catch (err) {
    setChildren(
      app,
      el("div", { class: "alert alert-err" }, err.message),
      el("button", { class: "btn-primary", onclick: () => loadAll() }, "Erneut versuchen"),
    );
  }
}

function getSelectedInquiry() {
  return state.inquiries.find((i) => i.id === state.selectedId) || null;
}

function replaceInquiryInState(updated) {
  const idx = state.inquiries.findIndex((i) => i.id === updated.id);
  if (idx >= 0) state.inquiries[idx] = updated;
  else state.inquiries.unshift(updated);
  backupInquiriesLocally(state.inquiries);
}

async function saveInquiry(inq, silent = false) {
  const res = await api(`/leasing/offers/${encodeURIComponent(inq.id)}`, "PUT", inq);
  replaceInquiryInState(res.inquiry);
  state.dirty = false;
  if (!silent) showToast("Gespeichert ✓");
  return res.inquiry;
}

// ─── Tools Panel (Test-Anfragen + Typeform Webhook / Import) ────────

function renderToolsBox() {
  if (!state.showTools) return null;

  const tfTokenInput = el("input", {
    type: "password",
    class: "inp",
    placeholder: "Optional: Typeform Personal Access Token (tfp_...)",
  });

  async function createTestPreset(preset, label) {
    try {
      state.flashError = "";
      const res = await api("/leasing/offers/manual", "POST", { preset });
      replaceInquiryInState(res.inquiry);
      state.selectedId = res.inquiry.id;
      state.showTools = false;
      document.getElementById("btn-tools").classList.remove("active");
      showToast(`${label} angelegt ✓`);
      render();
    } catch (err) {
      state.flashError = err.message;
      render();
    }
  }

  async function runTypeformImport(registerWebhook) {
    try {
      state.flashError = "";
      const tok = tfTokenInput.value.trim();
      const res = await api("/leasing/offers/import-typeform", "POST", {
        typeformToken: tok,
        formId: "XoFRHsaH",
        registerWebhook,
      });
      state.inquiries = res.inquiries || state.inquiries;
      await backupInquiriesLocally(state.inquiries);
      state.flashOk = `${res.imported} neue Typeform-Anfragen geladen${res.webhookRegistered ? " & Webhook automatisch bei Typeform aktiviert!" : "."}`;
      state.showTools = false;
      document.getElementById("btn-tools").classList.remove("active");
      render();
    } catch (err) {
      state.flashError = err.message;
      render();
    }
  }

  return el(
    "div",
    { class: "card", style: "border-color:#111" },
    el("div", { class: "row-between" },
      el("strong", {}, "Sofort testen & Typeform verbinden"),
      el("button", { class: "link-btn", onclick: () => { state.showTools = false; document.getElementById("btn-tools").classList.remove("active"); render(); } }, "Schließen"),
    ),
    el("div", { class: "muted small", style: "margin:4px 0 6px" }, "1-Klick-Testanfrage in der Vorschau öffnen (sendet noch nichts ab!):"),
    el("div", { class: "chips" },
      el("button", { type: "button", class: "chip", onclick: () => createTestPreset("jobrad", "JobRad-Test") }, "⚡ Test: JobRad (inkl. Korb)"),
      el("button", { type: "button", class: "chip", onclick: () => createTestPreset("businessbike", "BusinessBike-Test") }, "✨ Test: Business Bike"),
      el("button", { type: "button", class: "chip", onclick: () => createTestPreset("bikeleasing", "Bikeleasing-Test") }, "✨ Test: Bikeleasing.de"),
    ),
    state.webhookUrl
      ? el(
          "div",
          { style: "margin-top:10px;padding-top:8px;border-top:1px solid #eee" },
          el("div", { class: "lbl" }, "Typeform Webhook-URL (in Typeform → Connect → Webhooks einfügen):"),
          el(
            "div",
            { style: "display:flex;gap:5px;margin-top:3px" },
            el("input", { type: "text", class: "inp", readonly: true, value: state.webhookUrl }),
            el("button", { type: "button", class: "btn-secondary", style: "width:auto;white-space:nowrap", onclick: () => copyText(state.webhookUrl, "Webhook-URL") }, "Kopieren"),
          ),
        )
      : null,
    el(
      "div",
      { style: "margin-top:10px;padding-top:8px;border-top:1px solid #eee" },
      el("div", { class: "lbl" }, "Oder per Typeform-Token letzte Antworten laden & Webhook automatisch setzen:"),
      tfTokenInput,
      el(
        "div",
        { style: "display:flex;gap:5px;margin-top:6px" },
        el("button", { type: "button", class: "btn-secondary", onclick: () => runTypeformImport(true) }, "Antworten laden + Webhook aktivieren"),
      ),
    ),
  );
}

// ─── Listenansicht ──────────────────────────────────────────────────

function formatDateShort(iso) {
  try {
    return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso || "";
  }
}

function calcTotalGross(inq) {
  const bike = Number(inq.bike?.priceGross) || 0;
  const acc = (inq.accessories || [])
    .filter((a) => a.includedInOffer)
    .reduce((sum, a) => sum + (Number(a.priceGross) || 0), 0);
  const ship = inq.delivery?.withShipping ? Number(inq.delivery?.shippingCostGross) || 0 : 0;
  return round2(bike + acc + ship);
}

function renderList() {
  const openCount = state.inquiries.filter((i) => i.status === "open").length;
  const sentCount = state.inquiries.filter((i) => i.status === "sent").length;

  const filtered = state.inquiries.filter((i) => {
    if (state.filter === "open") return i.status === "open";
    if (state.filter === "sent") return i.status === "sent";
    return true;
  });

  const tabs = el(
    "div",
    { class: "tabs" },
    el("button", { type: "button", class: `tab-btn${state.filter === "open" ? " active" : ""}`, onclick: () => { state.filter = "open"; render(); } }, `Offen (${openCount})`),
    el("button", { type: "button", class: `tab-btn${state.filter === "sent" ? " active" : ""}`, onclick: () => { state.filter = "sent"; render(); } }, `Gesendet (${sentCount})`),
    el("button", { type: "button", class: `tab-btn${state.filter === "all" ? " active" : ""}`, onclick: () => { state.filter = "all"; render(); } }, `Alle (${state.inquiries.length})`),
  );

  const cards =
    filtered.length === 0
      ? [
          el(
            "div",
            { class: "card muted", style: "text-align:center;padding:20px 12px" },
            state.filter === "open"
              ? "Keine offenen Leasing-Anfragen. Klicke oben auf „+ Neu / Typeform“, um eine Testanfrage anzulegen oder Typeform zu verbinden."
              : "Noch keine Einträge in dieser Ansicht.",
          ),
        ]
      : filtered.map((inq) => {
          const jr = isJobrad(inq.provider);
          const isCanceled = inq.jobrad?.statusCode === "canceled";
          const accCount = (inq.accessories || []).length;
          return el(
            "div",
            {
              class: "card clickable",
              onclick: () => {
                state.selectedId = inq.id;
                state.flashError = "";
                state.flashOk = "";
                render();
              },
            },
            el(
              "div",
              { class: "row-between" },
              el("span", { class: `badge ${jr ? "badge-jobrad" : "badge-portal"}` }, jr ? "⚡ JobRad (API)" : `✨ ${inq.provider}`),
              el(
                "div",
                { style: "display:flex;gap:5px;align-items:center" },
                inq.status === "open"
                  ? el(
                      "button",
                      {
                        type: "button",
                        class: "chip",
                        style: "padding:1px 7px;font-size:10.5px",
                        title: "Als bereits versendet / erledigt abhaken",
                        onclick: async (e) => {
                          e.stopPropagation();
                          inq.status = "sent";
                          await saveInquiry(inq, true);
                          showToast("Als erledigt markiert ✓");
                          render();
                        },
                      },
                      "✓ Erledigt",
                    )
                  : null,
                el(
                  "span",
                  { class: `badge ${isCanceled ? "badge-canceled" : inq.status === "sent" ? "badge-sent" : "badge-open"}` },
                  isCanceled
                    ? "Storniert"
                    : inq.status === "sent"
                      ? inq.jobrad?.offerNumber || inq.manualPortalRef || "Gesendet ✓"
                      : "Offen",
                ),
              ),
            ),
            el("div", { class: "inq-name" }, `${inq.customer.firstName} ${inq.customer.lastName}`.trim()),
            el("div", { class: "inq-meta" }, `${inq.bike.modelName} · ${inq.bike.size}${accCount ? ` · +${accCount} Zubehör` : ""} · ${eur(calcTotalGross(inq))}`),
            el("div", { class: "inq-meta" }, `${inq.customer.email || "keine E-Mail"} · ${formatDateShort(inq.submittedAt)}`),
          );
        });

  setChildren(
    app,
    state.flashOk ? el("div", { class: "alert alert-ok" }, state.flashOk) : null,
    state.flashError ? el("div", { class: "alert alert-err" }, state.flashError) : null,
    renderToolsBox(),
    tabs,
    ...cards,
  );
}

// ─── Universal Formular-Scanner & Autofiller im aktiven Browser-Tab ───

async function runPortalAutofill(inq, btn) {
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Formular auf Seite wird gescannt …";
  state.flashError = "";
  state.flashOk = "";

  try {
    if (state.dirty) inq = await saveInquiry(inq, true);

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//.test(tab.url || "")) {
      throw new Error("Bitte im Browser-Tab links zuerst das Angebotsformular des Leasingportals öffnen.");
    }

    const [{ result: scan }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
        const isVisible = (el) => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) return false;
          const st = window.getComputedStyle(el);
          return st.display !== "none" && st.visibility !== "hidden";
        };
        const findLabel = (el) => {
          if (el.id) {
            const byFor = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            if (byFor) return clean(byFor.innerText);
          }
          const wrapLabel = el.closest("label");
          if (wrapLabel) return clean(wrapLabel.innerText);
          const ariaLabel = el.getAttribute("aria-label");
          if (ariaLabel) return clean(ariaLabel);
          const container = el.closest(".form-group, .field, mat-form-field, .v-input, .input-group, tr, div");
          if (container) {
            const lbl = container.querySelector("label, .label, mat-label, legend, th");
            if (lbl) return clean(lbl.innerText).slice(0, 100);
          }
          return "";
        };
        const findSection = (el) => {
          const sec = el.closest("fieldset, section, .card, .panel");
          if (!sec) return "";
          const h = sec.querySelector("legend, h1, h2, h3, h4");
          return h ? clean(h.innerText).slice(0, 80) : "";
        };

        const nodes = [...document.querySelectorAll("input, select, textarea")];
        const skipTypes = new Set(["hidden", "password", "file", "submit", "button", "reset", "image", "checkbox", "radio"]);
        const fields = [];
        let seq = 1;

        for (const node of nodes) {
          if (node.disabled || node.readOnly) continue;
          const tag = node.tagName.toLowerCase();
          const type = (node.getAttribute("type") || "text").toLowerCase();
          if (tag === "input" && skipTypes.has(type)) continue;
          if (!isVisible(node)) continue;

          const fid = `cly-f-${seq++}`;
          node.setAttribute("data-cly-fill-id", fid);

          const entry = {
            fieldId: fid,
            tag,
            type: tag === "input" ? type : tag,
            name: node.getAttribute("name") || undefined,
            id: node.id || undefined,
            label: findLabel(node) || undefined,
            placeholder: node.getAttribute("placeholder") || undefined,
            section: findSection(node) || undefined,
          };
          if (tag === "select") {
            entry.options = [...node.options].slice(0, 60).map((o) => ({
              value: o.value,
              text: clean(o.text),
            }));
          }
          fields.push(entry);
        }
        return { url: location.href, pageTitle: document.title, fields };
      },
    });

    if (!scan?.fields?.length) {
      throw new Error("Auf dieser Seite wurden keine offenen Eingabefelder gefunden. Bitte zuerst im Portal auf „Angebot erstellen“ gehen.");
    }

    btn.textContent = `KI ordnet ${scan.fields.length} Felder zu …`;
    const plan = await api(`/leasing/offers/${encodeURIComponent(inq.id)}/autofill-plan`, "POST", scan);
    const assignments = plan.assignments || [];

    if (assignments.length === 0) {
      throw new Error("Auf diesem Formular-Schritt passten keine eindeutigen Felder – nutze unten die 1-Klick-Kopier-Chips.");
    }

    const [{ result: filledCount }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [assignments],
      func: (items) => {
        let count = 0;
        for (const item of items) {
          const node = document.querySelector(`[data-cly-fill-id="${CSS.escape(item.fieldId)}"]`);
          if (!node) continue;
          node.focus();
          const proto =
            node instanceof HTMLSelectElement
              ? HTMLSelectElement.prototype
              : node instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement.prototype
                : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          if (setter) setter.call(node, item.value);
          else node.value = item.value;

          node.dispatchEvent(new InputEvent("input", { bubbles: true }));
          node.dispatchEvent(new Event("change", { bubbles: true }));
          node.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
          node.style.outline = "2px solid #15803d";
          node.style.backgroundColor = "#f0fdf4";
          count++;
        }
        return count;
      },
    });

    state.flashOk = `✓ ${filledCount} Felder auf der Seite ausgefüllt (grün markiert). Bei mehrseitigen Formularen einfach auf der nächsten Seite erneut klicken!`;
    render();
  } catch (err) {
    state.flashError = err.message;
    render();
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

// ─── Detail- & Vorschau-Cockpit ─────────────────────────────────────

function renderDetail(inq) {
  const jr = isJobrad(inq.provider);
  const portalEntry = (state.catalog.portals || []).find((p) => normKey(p.provider) === normKey(inq.provider)) || null;
  const totalEl = el("span", {}, eur(calcTotalGross(inq)));
  const saveIndicator = el("button", {
    type: "button",
    class: "link-btn",
    style: state.dirty ? "" : "display:none",
    onclick: async () => {
      try {
        await saveInquiry(inq);
        render();
      } catch (err) {
        state.flashError = err.message;
        render();
      }
    },
  }, "💾 Änderungen speichern");

  function markDirty() {
    state.dirty = true;
    saveIndicator.style.display = "";
    totalEl.textContent = eur(calcTotalGross(inq));
  }

  // Provider Auswahl
  const providerOptions = [
    ...new Set([inq.provider, ...(state.catalog.portals || []).map((p) => p.provider)]),
  ];
  const providerSelect = el(
    "select",
    {
      class: "inp",
      onchange: async (e) => {
        inq.provider = e.target.value;
        await saveInquiry(inq, true);
        render();
      },
    },
    providerOptions.map((p) =>
      el("option", { value: p, selected: p === inq.provider }, isJobrad(p) ? "Jobrad (Direkte API-Anbindung ⚡)" : `${p} (Portal-Assistent ✨)`),
    ),
  );

  // Spezialfelder aus Typeform (Nutzer-ID, Token, Bestellcode, QR, Quickstart, Kundenkommentar)
  const pm = inq.portalMeta || {};
  const specialNodes = [];
  if (pm.bikeleasingUserId) {
    specialNodes.push(mkChip("Bikeleasing Nutzer-ID", pm.bikeleasingUserId, true));
  }
  if (pm.euroradToken) {
    specialNodes.push(mkChip("Eurorad Token", pm.euroradToken, true));
  }
  if (pm.leaseABikeOrderCode) {
    specialNodes.push(mkChip("Lease a Bike Bestellcode", pm.leaseABikeOrderCode, true));
  }
  if (pm.businessBikeQuickstart != null) {
    specialNodes.push(mkChip("Quickstart", pm.businessBikeQuickstart ? "Ja" : "Nein", Boolean(pm.businessBikeQuickstart)));
  }
  if (pm.businessBikeEmployerId) {
    specialNodes.push(mkChip("Arbeitgeber-ID", pm.businessBikeEmployerId, true));
  }

  // Bike Auswahl
  const bikeSelect = el(
    "select",
    {
      class: "inp",
      onchange: (e) => {
        const preset = (state.catalog.bikes || []).find((b) => b.sku === e.target.value);
        if (preset) {
          inq.bike = {
            ...inq.bike,
            sku: preset.sku,
            brandName: preset.brandName,
            modelName: preset.modelName,
            size: preset.size,
            sizeCm: preset.sizeCm,
            modelYear: preset.modelYear,
            bidexCode: preset.bidexCode,
            categoryLabel: preset.categoryLabel,
            driveManufacturer: preset.driveManufacturer,
            batteryCapacity: preset.batteryCapacity,
          };
          markDirty();
        }
      },
    },
    (state.catalog.bikes || []).map((b) =>
      el("option", { value: b.sku, selected: b.sku === inq.bike.sku }, `${b.modelName} · ${b.size}`),
    ),
  );

  // Zubehoer-Liste
  const accListWrap = el("div");
  function renderAccessories() {
    if (!inq.accessories || inq.accessories.length === 0) {
      setChildren(accListWrap, el("div", { class: "muted small" }, "Kein Zubehör ausgewählt."));
      return;
    }
    setChildren(
      accListWrap,
      ...inq.accessories.map((a, idx) => {
        const blockedAtJobrad = jr && !a.jobradLeasable;
        return el(
          "div",
          { class: "acc-row" },
          el(
            "div",
            { class: "acc-head" },
            el(
              "label",
              { class: "acc-check" },
              el("input", {
                type: "checkbox",
                checked: a.includedInOffer,
                disabled: blockedAtJobrad,
                onchange: (e) => {
                  a.includedInOffer = e.target.checked;
                  markDirty();
                },
              }),
              el("span", { style: a.includedInOffer ? "" : "text-decoration:line-through;color:#9ca3af" }, `${a.brandName} ${a.modelName}`),
            ),
            el(
              "button",
              {
                type: "button",
                class: "icon-del",
                title: "Zubehör entfernen",
                onclick: () => {
                  inq.accessories.splice(idx, 1);
                  markDirty();
                  renderAccessories();
                },
              },
              "✕",
            ),
          ),
          blockedAtJobrad
            ? el("div", { class: "acc-warn" }, "Bei JobRad nicht leasingfähig → wird weggelassen & steht unten im Notizfeld.")
            : el(
                "div",
                { class: "acc-prices" },
                el("span", { class: "muted small" }, "Preis:"),
                el("input", {
                  type: "text",
                  class: "inp",
                  value: fmtPrice(a.priceGross),
                  title: "Verkaufspreis brutto (z. B. 0,00 für Gratis-Zugabe)",
                  onchange: (e) => {},
                  onblur: (e) => {
                    a.priceGross = parsePrice(e.target.value, a.priceGross);
                    if (a.priceGross > a.listPriceGross) a.listPriceGross = a.priceGross;
                    e.target.value = fmtPrice(a.priceGross);
                    markDirty();
                  },
                }),
                el("span", { class: "muted small" }, "UVP:"),
                el("input", {
                  type: "text",
                  class: "inp",
                  value: fmtPrice(a.listPriceGross),
                  title: "UVP brutto",
                  onblur: (e) => {
                    a.listPriceGross = Math.max(0.01, parsePrice(e.target.value, a.listPriceGross));
                    e.target.value = fmtPrice(a.listPriceGross);
                    markDirty();
                  },
                }),
              ),
        );
      }),
    );
  }
  renderAccessories();

  const addAccSelect = el(
    "select",
    {
      class: "inp",
      style: "margin-top:6px",
      onchange: (e) => {
        const sku = e.target.value;
        e.target.value = "";
        const preset = (state.catalog.accessories || []).find((x) => x.sku === sku);
        if (!preset) return;
        inq.accessories.push({
          id: `acc_${Date.now()}`,
          sku: preset.sku,
          typeformLabel: preset.modelName,
          brandName: preset.brandName,
          modelName: preset.modelName,
          categoryLabel: preset.categoryLabel,
          bidexCode: preset.bidexCode,
          jobradLeasable: preset.jobradLeasable,
          includedInOffer: jr ? preset.jobradLeasable : true,
          priceGross: preset.priceGross,
          listPriceGross: preset.listPriceGross,
        });
        if (jr && !preset.jobradLeasable && !inq.notes.includes("Körbe sind bei Jobrad")) {
          inq.notes = (inq.notes ? inq.notes + "\n\n" : "") +
            "Körbe sind bei Jobrad nicht leasingfähig und würden bei Annahme des Angebots separat abgerechnet werden.\n\nLG Team Clayton";
        }
        markDirty();
        render();
      },
    },
    el("option", { value: "" }, "+ Zubehör hinzufügen …"),
    (state.catalog.accessories || []).map((a) =>
      el("option", { value: a.sku }, `${a.brandName} ${a.modelName} (${eur(a.priceGross)})${!a.jobradLeasable ? " [kein JobRad]" : ""}`),
    ),
  );

  // Aktionsteil unten: JobRad API vs. Nicht-API Portal-Assistent
  const actionSection = jr ? renderJobradCockpit(inq) : renderNonApiPortalCockpit(inq, portalEntry);

  setChildren(
    app,
    el(
      "div",
      { class: "back-bar" },
      el("button", { type: "button", class: "link-btn", onclick: () => { state.selectedId = null; state.dirty = false; render(); } }, "← Zurück zur Übersicht"),
      el("div", { style: "display:flex;gap:10px;align-items:center" },
        saveIndicator,
        el(
          "button",
          {
            type: "button",
            class: "link-btn danger-link",
            onclick: async () => {
              if (!confirm("Diese Anfrage wirklich aus der Liste löschen?")) return;
              await api(`/leasing/offers/${encodeURIComponent(inq.id)}`, "DELETE");
              state.inquiries = state.inquiries.filter((x) => x.id !== inq.id);
              await backupInquiriesLocally(state.inquiries);
              state.selectedId = null;
              render();
            },
          },
          "Löschen",
        ),
      ),
    ),

    state.flashOk ? el("div", { class: "alert alert-ok" }, state.flashOk) : null,
    state.flashError ? el("div", { class: "alert alert-err" }, state.flashError) : null,

    pm.customerComment
      ? el("div", { class: "alert alert-warn" }, el("strong", {}, "Kunden-Frage / Kommentar aus Typeform: "), pm.customerComment)
      : null,

    pm.companyBikeQrUrl
      ? (() => {
          const qrBox = el("div", { style: "margin-top:6px" });
          return el(
            "div",
            { class: "alert alert-info" },
            el(
              "div",
              { class: "row-between" },
              el("strong", {}, "Company Bike QR-Code aus Typeform"),
              el(
                "button",
                {
                  type: "button",
                  class: "link-btn",
                  onclick: async (e) => {
                    const btn = e.currentTarget;
                    btn.textContent = "Lade …";
                    try {
                      const r = await api(`/leasing/offers/${encodeURIComponent(inq.id)}/qr`, "GET");
                      setChildren(qrBox, el("img", { src: r.dataUrl, style: "max-width:100%;border-radius:6px;border:1px solid #cbd5e1" }));
                      btn.textContent = "✓ Geladen";
                    } catch (err) {
                      setChildren(qrBox, el("div", { class: "small", style: "color:#991b1b" }, err.message));
                      btn.textContent = "Erneut versuchen";
                    }
                  },
                },
                "QR-Code hier anzeigen",
              ),
            ),
            qrBox,
          );
        })()
      : null,

    specialNodes.length > 0
      ? el("div", { class: "card" }, el("div", { class: "lbl" }, "Portal-Zugangscodes des Kunden (Klick = kopieren):"), el("div", { class: "chips" }, ...specialNodes))
      : null,

    el("h3", { class: "sec" }, "Leasinganbieter"),
    el("div", { class: "card" }, providerSelect),

    el("h3", { class: "sec" }, "Kunde"),
    el(
      "div",
      { class: "card" },
      el(
        "div",
        { class: "grid-2" },
        el("div", {}, el("span", { class: "lbl" }, "Vorname"), el("input", {
          type: "text",
          class: "inp",
          value: inq.customer.firstName,
          oninput: (e) => { inq.customer.firstName = e.target.value; markDirty(); },
        })),
        el("div", {}, el("span", { class: "lbl" }, "Nachname"), el("input", {
          type: "text",
          class: "inp",
          value: inq.customer.lastName,
          oninput: (e) => { inq.customer.lastName = e.target.value; markDirty(); },
        })),
      ),
      el("div", { style: "margin-top:6px" },
        el("span", { class: "lbl" }, "Geschäftliche / Portal-E-Mail"),
        el("input", {
          type: "email",
          class: "inp",
          value: inq.customer.email,
          oninput: (e) => { inq.customer.email = e.target.value.trim(); markDirty(); },
        }),
      ),
      jr
        ? el(
            "div",
            { style: "margin-top:6px" },
            el("span", { class: "lbl" }, "Kundentyp"),
            el(
              "div",
              { class: "seg" },
              el("button", {
                type: "button",
                class: inq.customerType !== "SELF_EMPLOYED" ? "active" : "",
                onclick: () => { inq.customerType = "EMPLOYEE"; markDirty(); render(); },
              }, "Arbeitnehmer:in"),
              el("button", {
                type: "button",
                class: inq.customerType === "SELF_EMPLOYED" ? "active" : "",
                onclick: () => { inq.customerType = "SELF_EMPLOYED"; markDirty(); render(); },
              }, "Selbstständig"),
            ),
          )
        : null,
    ),

    el("h3", { class: "sec" }, "E-Bike & Zubehör (Vorschau, anpassbar)"),
    el(
      "div",
      { class: "card" },
      bikeSelect,
      el(
        "div",
        { class: "grid-price" },
        el("div", {}, el("span", { class: "lbl" }, "Verkaufspreis brutto (€)"), el("input", {
          type: "text",
          class: "inp",
          value: fmtPrice(inq.bike.priceGross),
          onblur: (e) => {
            inq.bike.priceGross = Math.max(1, parsePrice(e.target.value, inq.bike.priceGross));
            if (inq.bike.priceGross > inq.bike.listPriceGross) inq.bike.listPriceGross = inq.bike.priceGross;
            e.target.value = fmtPrice(inq.bike.priceGross);
            markDirty();
          },
        })),
        el("div", {}, el("span", { class: "lbl" }, "UVP brutto (€)"), el("input", {
          type: "text",
          class: "inp",
          value: fmtPrice(inq.bike.listPriceGross),
          onblur: (e) => {
            inq.bike.listPriceGross = Math.max(inq.bike.priceGross, parsePrice(e.target.value, inq.bike.listPriceGross));
            e.target.value = fmtPrice(inq.bike.listPriceGross);
            markDirty();
          },
        })),
      ),
      el("div", { style: "margin-top:8px;padding-top:6px;border-top:1px solid #eee" }, accListWrap, addAccSelect),
      el("div", { class: "total-bar" }, el("span", {}, "Angebotssumme brutto"), totalEl),
    ),

    el("h3", { class: "sec" }, "Übergabe, Lieferdatum & Notiz"),
    el(
      "div",
      { class: "card" },
      inq.delivery?.dealerPartner
        ? el("div", { class: "alert alert-info", style: "margin-top:0" }, `Gewählter Fachhändler: ${inq.delivery.dealerPartner}`)
        : null,
      el(
        "div",
        { class: "seg" },
        el("button", {
          type: "button",
          class: !inq.delivery.withShipping ? "active" : "",
          onclick: () => {
            inq.delivery.withShipping = false;
            inq.delivery.shippingCostGross = 0;
            markDirty();
            render();
          },
        }, "Abholung Hamburg (0 €)"),
        el("button", {
          type: "button",
          class: inq.delivery.withShipping ? "active" : "",
          onclick: () => {
            inq.delivery.withShipping = true;
            if (!inq.delivery.shippingCostGross) inq.delivery.shippingCostGross = 59;
            markDirty();
            render();
          },
        }, "Versand / Händler"),
      ),
      el(
        "div",
        { class: "grid-2", style: "margin-top:6px" },
        inq.delivery.withShipping
          ? el("div", {}, el("span", { class: "lbl" }, "Versandkosten brutto (€)"), el("input", {
              type: "text",
              class: "inp",
              value: fmtPrice(inq.delivery.shippingCostGross),
              onblur: (e) => {
                inq.delivery.shippingCostGross = parsePrice(e.target.value, 59);
                e.target.value = fmtPrice(inq.delivery.shippingCostGross);
                markDirty();
              },
            }))
          : el("div", {}, el("span", { class: "lbl" }, "Versand"), el("div", { class: "muted small", style: "padding-top:7px" }, "Ohne Versand (0,00 €)")),
        el("div", {}, el("span", { class: "lbl" }, "Vorauss. Lieferdatum"), el("input", {
          type: "date",
          class: "inp",
          value: inq.deliveryDate,
          onchange: (e) => { inq.deliveryDate = e.target.value; markDirty(); },
        })),
      ),
      el(
        "div",
        { style: "margin-top:6px" },
        el("span", { class: "lbl" }, "Angebotsnotiz für den Kunden"),
        el("textarea", {
          class: "inp",
          value: inq.notes || "",
          placeholder: "Optionale Notiz im Angebot …",
          oninput: (e) => { inq.notes = e.target.value; markDirty(); },
        }),
      ),
    ),

    actionSection,
  );
}

function mkChip(keyLabel, value, highlight = false) {
  const valStr = String(value ?? "");
  return el(
    "button",
    {
      type: "button",
      class: `chip${highlight ? " highlight" : ""}`,
      title: `Klicken zum Kopieren: ${valStr}`,
      onclick: () => copyText(valStr, keyLabel),
    },
    el("span", { class: "k" }, `${keyLabel}:`),
    el("span", { class: "v" }, valStr),
  );
}

// ─── JobRad Direkt-API Cockpit (ohne Portal-Login!) ─────────────────

function renderJobradCockpit(inq) {
  const jrState = inq.jobrad || {};
  const elig = jrState.eligibility;
  const hasOffer = Boolean(jrState.offerId);
  const isEditable = !hasOffer || jrState.statusCode === "draft";
  const isCanceled = jrState.statusCode === "canceled";

  async function runEligibility(btn) {
    btn.disabled = true;
    btn.textContent = "Prüfe bei JobRad …";
    state.flashError = "";
    try {
      if (state.dirty) inq = await saveInquiry(inq, true);
      const res = await api(`/leasing/offers/${encodeURIComponent(inq.id)}/jobrad/eligibility`, "POST", {
        email: inq.customer.email,
        customerType: inq.customerType,
      });
      replaceInquiryInState(res.inquiry);
      render();
    } catch (err) {
      state.flashError = err.message;
      render();
    }
  }

  async function runSendOrUpdate(btn) {
    const isUpd = Boolean(inq.jobrad?.offerId && inq.jobrad?.statusCode === "draft");
    if (!isUpd && !confirm(`JobRad-Angebot über ${eur(calcTotalGross(inq))} jetzt verbindlich an ${inq.customer.email} senden?`)) {
      return;
    }
    btn.disabled = true;
    btn.textContent = isUpd ? "Aktualisiere Angebot bei JobRad …" : "Sende Angebot an JobRad …";
    state.flashError = "";
    state.flashOk = "";
    try {
      await saveInquiry(inq, true);
      const res = await api(`/leasing/offers/${encodeURIComponent(inq.id)}/jobrad/send`, "POST", {});
      replaceInquiryInState(res.inquiry);
      state.flashOk =
        res.mode === "updated"
          ? `✓ JobRad-Angebot ${res.inquiry.jobrad?.offerNumber} wurde direkt per API aktualisiert!`
          : `✓ JobRad-Angebot ${res.inquiry.jobrad?.offerNumber} erstellt & an ${inq.customer.email} zugestellt!`;
      render();
    } catch (err) {
      state.flashError = err.message;
      render();
    }
  }

  async function runRefresh(btn) {
    btn.disabled = true;
    btn.textContent = "Lade Status …";
    try {
      const res = await api(`/leasing/offers/${encodeURIComponent(inq.id)}/jobrad/refresh`, "POST", {});
      replaceInquiryInState(res.inquiry);
      showToast("JobRad-Status aktualisiert ✓");
      render();
    } catch (err) {
      state.flashError = err.message;
      render();
    }
  }

  async function runCancel() {
    if (!confirm(`JobRad-Angebot ${jrState.offerNumber || ""} wirklich bei JobRad stornieren?`)) return;
    try {
      const res = await api(`/leasing/offers/${encodeURIComponent(inq.id)}/jobrad/cancel`, "POST", {
        cancelReason: "customer_wants_different_bicycle",
      });
      replaceInquiryInState(res.inquiry);
      state.flashOk = `Angebot ${jrState.offerNumber || ""} wurde bei JobRad storniert.`;
      render();
    } catch (err) {
      state.flashError = err.message;
      render();
    }
  }

  return el(
    "div",
    {},
    el("h3", { class: "sec" }, "JobRad Connect API (kein Portal-Login nötig)"),
    el(
      "div",
      { class: "card" },
      // Vorab-Check
      elig
        ? el(
            "div",
            { class: `alert ${elig.eligible ? "alert-ok" : "alert-info"}`, style: "margin-top:0" },
            el(
              "div",
              { style: "font-weight:600" },
              elig.registered && elig.eligible
                ? "✓ Kunde ist bei JobRad registriert & leasingberechtigt"
                : elig.eligible
                  ? "✓ Kunde/Arbeitgeber ist leasingberechtigt (noch nicht im Portal registriert)"
                  : "ℹ Kunde aktuell noch nicht mit registriertem JobRad-Konto verknüpft (Angebot kann trotzdem gesendet werden)",
            ),
            elig.policyLabels?.length
              ? el("div", { class: "small", style: "margin-top:3px" }, elig.policyLabels.join(" · "))
              : null,
          )
        : null,
      el(
        "button",
        {
          type: "button",
          class: "btn-secondary",
          style: "margin-bottom:8px",
          onclick: (e) => runEligibility(e.currentTarget),
        },
        elig ? "↻ Arbeitgeber- & LRV-Check erneut ausführen" : "🔍 Vorab prüfen: Ist Kunde / Arbeitgeber bei JobRad berechtigt?",
      ),

      // Status-Box nach Versand
      hasOffer
        ? el(
            "div",
            { class: `alert ${isCanceled ? "alert-err" : "alert-ok"}` },
            el(
              "div",
              { class: "row-between" },
              el("strong", { style: "font-size:13.5px" }, `${jrState.offerNumber || "JobRad-Angebot"}${jrState.offerCode ? ` · Code ${jrState.offerCode}` : ""}`),
              el("button", { type: "button", class: "link-btn", onclick: (e) => runRefresh(e.currentTarget) }, "↻ Status aktualisieren"),
            ),
            el("div", { style: "margin-top:3px" }, jrState.statusTextDe || jrState.statusCode),
            jrState.infos?.length ? el("div", { class: "small muted", style: "margin-top:3px" }, jrState.infos.join(" · ")) : null,
          )
        : null,

      // Hauptbutton Senden / Aktualisieren
      !isCanceled && isEditable
        ? el(
            "button",
            {
              type: "button",
              class: "btn-primary btn-green",
              onclick: (e) => runSendOrUpdate(e.currentTarget),
            },
            hasOffer
              ? `💾 Geändertes Angebot per API an JobRad übertragen (${jrState.offerNumber})`
              : `🚀 Freigeben & Angebot (${eur(calcTotalGross(inq))}) an JobRad senden`,
          )
        : !isCanceled
          ? el("div", { class: "muted small" }, "Der Kunde hat den Antrag bereits gestartet – das Angebot ist bei JobRad daher nicht mehr editierbar.")
          : null,

      // Stornieren (ohne Login!)
      hasOffer && !isCanceled && isEditable
        ? el(
            "div",
            { style: "margin-top:8px;text-align:right" },
            el("button", { type: "button", class: "btn-danger", onclick: runCancel }, "Angebot bei JobRad stornieren"),
          )
        : null,
    ),
  );
}

// ─── Nicht-API Portal-Assistent (KI-Autofill + 1-Klick-Kopier-Chips) ───

function renderNonApiPortalCockpit(inq, portalEntry) {
  const bikeChips = [
    mkChip("E-Mail", inq.customer.email),
    mkChip("Vorname", inq.customer.firstName),
    mkChip("Nachname", inq.customer.lastName),
    mkChip("Marke", inq.bike.brandName),
    mkChip("Modell", inq.bike.modelName),
    mkChip("Größe", inq.bike.size),
    mkChip("cm", inq.bike.sizeCm),
    mkChip("Modelljahr", inq.bike.modelYear),
    mkChip("Motor", inq.bike.driveManufacturer),
    mkChip("Akku (Wh)", inq.bike.batteryCapacity),
    mkChip("Bike-Preis", fmtPrice(inq.bike.priceGross)),
    mkChip("Bike-UVP", fmtPrice(inq.bike.listPriceGross)),
  ];
  if (inq.delivery.withShipping) {
    bikeChips.push(mkChip("Versand", fmtPrice(inq.delivery.shippingCostGross)));
  }
  if (inq.notes?.trim()) {
    bikeChips.push(mkChip("Notiz", inq.notes.trim()));
  }

  const includedAccs = (inq.accessories || []).filter((a) => a.includedInOffer);
  const portalRefInput = el("input", {
    type: "text",
    class: "inp",
    placeholder: "Optional: Angebotsnummer aus dem Portal notieren …",
    value: inq.manualPortalRef || "",
    oninput: (e) => { inq.manualPortalRef = e.target.value; },
  });

  return el(
    "div",
    {},
    el("h3", { class: "sec" }, `${inq.provider} – Ausfüll- & Kopier-Assistent`),
    el(
      "div",
      { class: "card" },
      portalEntry?.dealerUrl
        ? el(
            "button",
            {
              type: "button",
              class: "btn-secondary",
              style: "margin-bottom:7px",
              onclick: async () => {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab?.id && (!tab.url || tab.url === "chrome://newtab/")) {
                  chrome.tabs.update(tab.id, { url: portalEntry.dealerUrl });
                } else {
                  chrome.tabs.create({ url: portalEntry.dealerUrl });
                }
              },
            },
            `🌐 ${inq.provider} Händlerportal öffnen ↗`,
          )
        : null,

      el(
        "button",
        {
          type: "button",
          class: "btn-primary",
          onclick: (e) => runPortalAutofill(inq, e.currentTarget),
        },
        "✨ Sichtbare Formularfelder auf dieser Seite ausfüllen",
      ),
      el("div", { class: "muted small", style: "margin-top:5px" }, "Funktioniert auch Schritt für Schritt über mehrseitige Portal-Formulare. Oder einzelne Werte per Klick kopieren:"),

      el("div", { class: "lbl", style: "margin-top:9px" }, "Kunde & Bike (1-Klick Kopieren):"),
      el("div", { class: "chips" }, ...bikeChips),

      includedAccs.length > 0
        ? el(
            "div",
            { style: "margin-top:9px" },
            el("div", { class: "lbl" }, `Zubehör (${includedAccs.length} Positionen – Klick kopiert Wert):`),
            ...includedAccs.map((a, i) =>
              el(
                "div",
                { class: "chips", style: "margin-top:4px" },
                mkChip(`#${i + 1} Marke`, a.brandName),
                mkChip("Bezeichnung", a.modelName),
                mkChip("Preis", fmtPrice(a.priceGross)),
              ),
            ),
          )
        : null,

      el(
        "div",
        { style: "margin-top:12px;padding-top:10px;border-top:1px solid #eee" },
        portalRefInput,
        el(
          "button",
          {
            type: "button",
            class: `btn-primary ${inq.status === "sent" ? "" : "btn-green"}`,
            style: "margin-top:6px",
            onclick: async () => {
              inq.status = inq.status === "sent" ? "open" : "sent";
              await saveInquiry(inq, true);
              showToast(inq.status === "sent" ? "Als versendet markiert ✓" : "Wieder auf Offen gesetzt");
              if (inq.status === "sent") state.selectedId = null;
              render();
            },
          },
          inq.status === "sent" ? "↩ Wieder als ‚Offen‘ markieren" : `✓ Angebot in ${inq.provider} abgeschickt (erledigt)`,
        ),
      ),
    ),
  );
}

function render() {
  const selected = getSelectedInquiry();
  if (selected) renderDetail(selected);
  else renderList();
}

loadAll();
