// Popup: liest den sichtbaren Text des aktiven Portal-Tabs (alle Leasinganbieter inkl. Jobrad),
// zeigt eine editierbare Vorschau inkl. KI-Artikel-Mapping, Projektauswahl, Lieferadressen-Status
// & Live-Neuberechnung und legt nach Bestaetigung den Auftrag in Xentral an.

const app = document.getElementById("app");
const CUSTOM_PROVIDER = "__custom__";

let state = {
  settings: null,
  url: null,
  data: null,
  projectId: "",
  selectedProviderKey: "",
  providerName: "",
  discountPercent: 0,
  rawDiscount: "0",
  docAddress: { name: "", street: "", zipCode: "", city: "", country: "DE" },
  editingAddress: false,
  customerEmail: "",
  shipAddress: { street: "", zipCode: "", city: "", country: "DE" },
  editingShipAddress: false,
  shipDecision: "", // "confirmed" | "clarify" | "" (nur relevant bei Leasing Versand)
  rows: [],
};

document.getElementById("open-options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

document.getElementById("open-sidepanel")?.addEventListener("click", async () => {
  try {
    const win = await chrome.windows.getCurrent();
    if (chrome.sidePanel?.open && win?.id != null) {
      await chrome.sidePanel.open({ windowId: win.id });
      window.close();
    }
  } catch (err) {
    console.warn("Side-Panel konnte nicht geöffnet werden:", err);
  }
});

async function refreshOpenOffersBadge() {
  try {
    const { serverUrl, apiKey, typeformToken } = state.settings || {};
    if (!serverUrl || !apiKey) return;
    const headers = { Authorization: `Bearer ${apiKey}` };
    if (typeformToken) headers["X-Typeform-Token"] = typeformToken;
    const res = await fetch(serverUrl.replace(/\/+$/, "") + "/leasing/offers", { headers });
    if (!res.ok) return;
    const data = await res.json();
    const openCount = (data.inquiries || []).filter((i) => i.status === "open").length;
    const badge = document.getElementById("open-count");
    if (badge && openCount > 0) {
      badge.textContent = String(openCount);
      badge.style.display = "inline-block";
    }
  } catch {
    // ignore badge fetch errors
  }
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "value") e.value = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c instanceof Node ? c : String(c));
  return e;
}

const round2 = (n) => Math.round(n * 100) / 100;
const eur = (n) => Number(n).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const formatInputPrice = (n) => Number(n).toFixed(2).replace(".", ",");

function parseNumberInput(raw, max = Infinity) {
  const s = String(raw ?? "").trim().replace(/\s|€|%/g, "");
  if (!s) return NaN;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 && n <= max ? round2(n) : NaN;
}

const isValidEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim());
const isValidDocAddress = (a) => Boolean(a?.name?.trim() && a?.street?.trim() && a?.zipCode?.trim() && a?.city?.trim());
const isValidShipAddress = (a) => Boolean(a?.street?.trim() && a?.zipCode?.trim() && a?.city?.trim());

function isVersandProject() {
  const projects = state.data?.projects || [];
  const p = projects.find((x) => x.id === state.projectId);
  if (!p) return false;
  return !(/abholung/i.test(p.name) || /abholung/i.test(p.keyName));
}

const setChildren = (target, ...nodes) => target.replaceChildren(...nodes.flat().filter(Boolean));
const show = (...nodes) => setChildren(app, ...nodes);
const message = (text, cls = "muted") => show(el("p", { class: cls }, text));

async function api(path, body) {
  const { serverUrl, apiKey } = state.settings;
  const res = await fetch(serverUrl.replace(/\/+$/, "") + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Serverfehler ${res.status}`);
  return data;
}

function applyProviderSelection(key) {
  const providers = state.data.providers || [];
  const found = providers.find((p) => p.name === key);
  if (found) {
    state.selectedProviderKey = found.name;
    state.providerName = found.name;
    state.discountPercent = found.discountPercent;
    state.rawDiscount = String(found.discountPercent).replace(".", ",");
    state.docAddress = { ...found.documentAddress };
    state.editingAddress = false;
  } else {
    state.selectedProviderKey = CUSTOM_PROVIDER;
    state.providerName = state.data.order.detectedProvider || "";
    const la = state.data.order.lessor?.address;
    state.docAddress = la
      ? { name: la.name || "", street: la.street || "", zipCode: la.zipCode || "", city: la.city || "", country: la.country || "DE" }
      : { name: "", street: "", zipCode: "", city: "", country: "DE" };
    state.editingAddress = true;
  }
}

async function init() {
  const local = await fetch(chrome.runtime.getURL("config.local.json")).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const stored = await chrome.storage.local.get(["serverUrl", "apiKey", "typeformToken"]);
  state.settings = {
    serverUrl: stored.serverUrl || local.serverUrl || "https://jobrad-xentral-webhook-production.up.railway.app",
    apiKey: stored.apiKey || local.apiKey || "",
    typeformToken: stored.typeformToken || local.typeformToken || "",
  };
  if (!state.settings.serverUrl || !state.settings.apiKey) {
    return message("Bitte zuerst Server-URL und API-Schlüssel unter „Einstellungen“ hinterlegen.", "warn");
  }
  refreshOpenOffersBadge();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//.test(tab.url || "")) {
    return message("Bitte im Leasingportal die Detailseite des Vorgangs öffnen.", "warn");
  }
  state.url = tab.url;
  message("Seite wird ausgelesen & Artikel werden per KI zugeordnet …");
  try {
    const [{ result: text }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => document.body.innerText,
    });
    state.data = await api("/leasing/extract", { url: tab.url, text });
    state.projectId = state.data.suggestedProjectId || "";
    state.customerEmail = state.data.order.customer?.email || "";
    const ca = state.data.order.customer?.address;
    state.shipAddress = ca
      ? { street: ca.street || "", zipCode: ca.zipCode || "", city: ca.city || "", country: ca.country || "DE" }
      : { street: "", zipCode: "", city: "", country: "DE" };
    state.editingShipAddress = false;
    // Fehlt die Adresse im Portal komplett -> automatisch auf "Lieferadresse klären" vorbelegen;
    // steht eine Adresse da -> bei Versand aktiv mit 1 Klick bestaetigen oder auf "klaeren" setzen.
    state.shipDecision = isValidShipAddress(state.shipAddress) ? "" : "clarify";

    applyProviderSelection(state.data.provider ? state.data.provider.name : CUSTOM_PROVIDER);
    state.rows = state.data.lines.map((l) => ({
      kind: l.kind,
      label: l.label,
      category: l.category || null,
      quantity: l.quantity || 1,
      gross: l.gross,
      rawPrice: formatInputPrice(l.gross),
      productId: l.productId || "",
      candidates: l.candidates || [],
      note: l.note || null,
    }));
    render();
  } catch (err) {
    show(
      el("div", { class: "error" }, err.message),
      el("button", { class: "primary", onclick: () => init() }, "Erneut versuchen"),
    );
  }
}

let closeActiveCombo = null;
document.addEventListener("mousedown", (e) => {
  if (closeActiveCombo && !e.target.closest(".combo")) closeActiveCombo();
});

const normSearch = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss");

function productSelect(row, catalog, onSelect) {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const candidateIds = new Set(row.candidates.map((c) => c.id));
  const restSorted = catalog
    .filter((p) => !candidateIds.has(p.id))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "de"));

  const labelFor = (id) => {
    const p = byId.get(id);
    return p ? `${p.name} (${p.number})` : "– Artikel wählen –";
  };

  const trigger = el(
    "button",
    { type: "button", class: `combo-btn${row.productId ? "" : " missing"}`, title: labelFor(row.productId) },
    labelFor(row.productId),
  );
  const wrap = el("div", { class: "combo" }, trigger);

  let panel = null;
  function close() {
    if (panel) {
      panel.remove();
      panel = null;
    }
    if (closeActiveCombo === close) closeActiveCombo = null;
  }

  function choose(id) {
    close();
    trigger.textContent = labelFor(id);
    trigger.title = labelFor(id);
    trigger.classList.toggle("missing", !id);
    onSelect(id);
  }

  function open() {
    if (panel) {
      close();
      return;
    }
    if (closeActiveCombo) closeActiveCombo();
    closeActiveCombo = close;

    const searchInput = el("input", {
      type: "text",
      class: "combo-search",
      placeholder: "Artikel oder SKU suchen …",
    });
    const listEl = el("div", { class: "combo-list" });

    // Nach oben oeffnen, falls unten im Popup wenig Platz ist
    const rect = trigger.getBoundingClientRect();
    const dropUp = window.innerHeight - rect.bottom < 230 && rect.top > 230;
    panel = el("div", { class: `combo-panel${dropUp ? " drop-up" : ""}` }, el("div", { class: "combo-search-wrap" }, searchInput), listEl);

    let visibleItems = [];
    let focusIdx = -1;

    function updateFocus() {
      const nodes = listEl.querySelectorAll(".combo-opt");
      nodes.forEach((n, i) => {
        n.classList.toggle("focused", i === focusIdx);
        if (i === focusIdx) n.scrollIntoView({ block: "nearest" });
      });
    }

    function renderList() {
      const terms = normSearch(searchInput.value).split(/\s+/).filter(Boolean);
      const matches = (p) => {
        if (terms.length === 0) return true;
        const hay = normSearch(`${p.name} ${p.number}`);
        return terms.every((t) => hay.includes(t));
      };

      const cands = row.candidates.filter(matches);
      const others = restSorted.filter(matches);
      visibleItems = [...cands, ...others];
      focusIdx = visibleItems.length > 0 && terms.length > 0 ? 0 : -1;

      const mkOpt = (p) =>
        el(
          "div",
          {
            class: `combo-opt${p.id === row.productId ? " selected" : ""}`,
            onclick: () => choose(p.id),
          },
          el("span", {}, p.name),
          el("span", { class: "sku" }, p.number),
        );

      const children = [];
      if (terms.length === 0 && row.productId) {
        children.push(
          el(
            "div",
            { class: "combo-opt", style: "color:#888;border-bottom:1px solid #f2f2f2", onclick: () => choose("") },
            el("span", {}, "– Auswahl zurücksetzen –"),
          ),
        );
      }
      if (cands.length > 0) {
        children.push(el("div", { class: "combo-group" }, "Vorschläge"), ...cands.map(mkOpt));
      }
      if (others.length > 0) {
        children.push(el("div", { class: "combo-group" }, cands.length > 0 ? "Alle Artikel" : "Artikel"), ...others.map(mkOpt));
      }
      if (visibleItems.length === 0) {
        children.push(el("div", { class: "combo-empty" }, "Kein passender Artikel gefunden."));
      }
      listEl.replaceChildren(...children);
      updateFocus();
    }

    searchInput.addEventListener("input", renderList);
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (visibleItems.length > 0) {
          focusIdx = (focusIdx + 1) % visibleItems.length;
          updateFocus();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (visibleItems.length > 0) {
          focusIdx = focusIdx <= 0 ? visibleItems.length - 1 : focusIdx - 1;
          updateFocus();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const pick = visibleItems[focusIdx >= 0 ? focusIdx : 0];
        if (pick) choose(pick.id);
      }
    });

    renderList();
    wrap.append(panel);
    searchInput.focus();
  }

  trigger.addEventListener("click", open);
  return wrap;
}

function render() {
  const { order, providers = [], catalog, projects = [], warnings, existing } = state.data;
  const c = order.customer;
  const portalLessor = order.lessor?.address;

  const leasingProjects = projects.filter((p) => /leasing/i.test(p.name) || /leasing/i.test(p.keyName));
  const selectableProjects = leasingProjects.length > 0 ? leasingProjects : projects;

  const staticWarnings = (warnings || []).filter(
    (w) =>
      !w.startsWith("Summe der Positionen") &&
      !w.startsWith("Leasinggeber im Portal") &&
      !w.startsWith("Lieferadresse des Kunden"),
  );

  const titleRef = el("div", { class: "ref" });
  const projectGroup = el("div", { class: "project-group" });
  const projectNote = el("div", { class: "note", style: "margin-top:4px;display:none" }, "Bitte Projekt für die Lagerzuordnung wählen.");
  const providerBox = el("div");
  const lessorBox = el("div", { class: "box" });
  const customerBox = el("div", { class: "box" });
  const linesBody = el("tbody");
  const subtotalCell = el("td", { class: "num" });
  const discountCell = el("td", { class: "num" });
  const totalCell = el("td", { class: "num" });
  const diffWarn = el("div", { class: "warn", style: "display:none" });
  const button = el("button", { class: "primary", onclick: () => create(button) }, "Auftrag in Xentral anlegen");

  const discountInput = el("input", {
    type: "text",
    inputmode: "decimal",
    class: "pct",
    value: state.rawDiscount,
    title: "Händler-Einkaufsrabatt (%)",
    oninput: (e) => {
      state.rawDiscount = e.target.value;
      state.discountPercent = parseNumberInput(state.rawDiscount, 50);
      discountInput.classList.toggle("invalid", Number.isNaN(state.discountPercent));
      recalculate();
    },
  });

  function recalculate() {
    titleRef.textContent = `${state.providerName || "Leasing"} · ${order.portalReference}`;
    let grossSum = 0;
    let hasInvalidPrice = false;
    let hasMissingProduct = false;
    const hasMissingProject = !state.projectId;
    const versand = isVersandProject();
    const hasMissingShipDecision = versand && !state.shipDecision;
    const hasMissingConfirmedShipAddr = versand && state.shipDecision === "confirmed" && !isValidShipAddress(state.shipAddress);
    const hasInvalidDiscount = Number.isNaN(state.discountPercent);
    const hasMissingProvider = !state.providerName.trim();
    const hasMissingAddress = !isValidDocAddress(state.docAddress);
    const hasInvalidEmail = !isValidEmail(state.customerEmail);

    for (const row of state.rows) {
      if (!row.productId) hasMissingProduct = true;
      if (Number.isNaN(row.gross)) hasInvalidPrice = true;
      else grossSum += row.gross * row.quantity;
    }
    grossSum = round2(grossSum);
    const pct = hasInvalidDiscount ? 0 : state.discountPercent;
    const discount = round2(grossSum * (pct / 100));
    const netPayable = round2(grossSum - discount);

    subtotalCell.textContent = eur(grossSum);
    discountCell.textContent = eur(-discount);
    totalCell.textContent = eur(netPayable);

    if (!hasInvalidPrice && order.totalGross != null && Math.abs(grossSum - order.totalGross) > 0.01) {
      const diff = round2(grossSum - order.totalGross);
      diffWarn.style.display = "block";
      diffWarn.textContent = `Abweichung vom Portal-Gesamtpreis (${eur(order.totalGross)}): Positionen ${eur(grossSum)} (${diff > 0 ? "+" : ""}${eur(diff)})`;
    } else {
      diffWarn.style.display = "none";
    }

    button.disabled =
      existing ||
      hasMissingProject ||
      hasMissingProvider ||
      hasMissingAddress ||
      hasInvalidEmail ||
      hasMissingShipDecision ||
      hasMissingConfirmedShipAddr ||
      hasMissingProduct ||
      hasInvalidPrice ||
      hasInvalidDiscount ||
      state.rows.length === 0;

    button.textContent = existing
      ? "Bereits in Xentral vorhanden"
      : hasMissingProject
        ? "Bitte Projekt auswählen"
        : hasMissingProvider
          ? "Bitte Leasinganbieter angeben"
          : hasMissingAddress
            ? "Bitte Rechnungsadresse vervollständigen"
            : hasInvalidEmail
              ? "Bitte Kunden-E-Mail prüfen"
              : hasMissingShipDecision
                ? "Bitte Lieferadresse bestätigen oder ‚klären‘ wählen"
                : hasMissingConfirmedShipAddr
                  ? "Bitte Lieferadresse eintragen oder ‚klären‘ wählen"
                  : hasInvalidPrice || hasInvalidDiscount
                    ? "Bitte gültige Preise / Rabatt eingeben"
                    : hasMissingProduct
                      ? "Bitte alle Artikel zuordnen"
                      : "Auftrag in Xentral anlegen";
  }

  function renderProviderAndLessor() {
    const providerSelect = el(
      "select",
      {
        class: state.providerName.trim() ? "" : "missing",
        onchange: (e) => {
          applyProviderSelection(e.target.value);
          discountInput.value = state.rawDiscount;
          discountInput.classList.remove("invalid");
          renderProviderAndLessor();
          recalculate();
        },
      },
      providers.map((p) =>
        el("option", { value: p.name, selected: state.selectedProviderKey === p.name }, `${p.name} (${p.discountPercent} % Rabatt)`),
      ),
      el("option", { value: CUSTOM_PROVIDER, selected: state.selectedProviderKey === CUSTOM_PROVIDER }, "Anderer Anbieter / Manuell …"),
    );

    const customInput =
      state.selectedProviderKey === CUSTOM_PROVIDER
        ? el("input", {
            type: "text",
            class: `inline-input${state.providerName.trim() ? "" : " missing"}`,
            placeholder: "Anbieter-Name (wird als Tag in Xentral gesetzt, z. B. Eurorad)",
            value: state.providerName,
            oninput: (e) => {
              state.providerName = e.target.value;
              e.target.classList.toggle("missing", !state.providerName.trim());
              recalculate();
            },
          })
        : null;

    setChildren(providerBox, providerSelect, customInput);

    const d = state.docAddress;
    const differsFromPortal =
      portalLessor?.name && portalLessor?.zipCode && (portalLessor.zipCode !== d.zipCode || portalLessor.name !== d.name);

    if (!state.editingAddress && isValidDocAddress(d)) {
      setChildren(
        lessorBox,
        el("div", {}, `${d.name}, ${d.street}, ${d.zipCode} ${d.city}`),
        differsFromPortal
          ? el(
              "div",
              { class: "note", style: "margin-top:4px" },
              `Im Portal steht: ${order.lessor.raw} · `,
              el(
                "a",
                {
                  href: "#",
                  style: "color:#7a5200",
                  onclick: (e) => {
                    e.preventDefault();
                    state.docAddress = {
                      name: portalLessor.name || d.name,
                      street: portalLessor.street,
                      zipCode: portalLessor.zipCode,
                      city: portalLessor.city,
                      country: portalLessor.country || "DE",
                    };
                    renderProviderAndLessor();
                    recalculate();
                  },
                },
                "Portal-Adresse übernehmen",
              ),
            )
          : null,
      );
    } else {
      const mkField = (key, placeholder) =>
        el("input", {
          type: "text",
          class: `inline-input${d[key]?.trim() ? "" : " missing"}`,
          placeholder,
          value: d[key] || "",
          oninput: (e) => {
            d[key] = e.target.value;
            e.target.classList.toggle("missing", !d[key].trim());
            recalculate();
          },
        });
      lessorBox.replaceChildren(
        mkField("name", "Firma Leasinggeber (z. B. PEAC (Germany) GmbH)"),
        mkField("street", "Straße & Hausnr. / Postfach"),
        el("div", { class: "addr-grid" }, mkField("zipCode", "PLZ"), mkField("city", "Ort"), mkField("country", "DE")),
      );
    }
  }

  function renderCustomerBox() {
    const emailNode = isValidEmail(c.email)
      ? el("div", { class: "muted" }, c.email)
      : el("input", {
          type: "email",
          class: `inline-input${isValidEmail(state.customerEmail) ? "" : " missing"}`,
          placeholder: "Kunden-E-Mail eintragen …",
          value: state.customerEmail,
          oninput: (e) => {
            state.customerEmail = e.target.value.trim();
            e.target.classList.toggle("missing", !isValidEmail(state.customerEmail));
            recalculate();
          },
        });

    const sa = state.shipAddress;
    const versand = isVersandProject();
    const showAddrEditor = state.editingShipAddress || (versand && state.shipDecision === "confirmed" && !isValidShipAddress(sa));

    let addrNode;
    if (showAddrEditor) {
      const req = versand && state.shipDecision === "confirmed";
      const mkShip = (key, placeholder) =>
        el("input", {
          type: "text",
          class: `inline-input${req && !sa[key]?.trim() ? " missing" : ""}`,
          placeholder,
          value: sa[key] || "",
          oninput: (e) => {
            sa[key] = e.target.value;
            e.target.classList.toggle("missing", req && !sa[key].trim());
            recalculate();
          },
        });
      addrNode = el(
        "div",
        {},
        mkShip("street", "Lieferadresse: Straße & Hausnr."),
        el("div", { class: "addr-grid" }, mkShip("zipCode", "PLZ"), mkShip("city", "Ort"), mkShip("country", "DE")),
      );
    } else {
      addrNode = el(
        "div",
        {},
        isValidShipAddress(sa) ? `${sa.street}, ${sa.zipCode} ${sa.city} (${sa.country || "DE"})` : "– Keine Lieferadresse im Portal sichtbar –",
      );
    }

    let decisionNode = null;
    if (versand) {
      const groupCls = `project-group${!state.shipDecision ? " missing" : ""}`;
      decisionNode = el(
        "div",
        { class: "ship-decision-wrap" },
        el(
          "div",
          { class: groupCls },
          el(
            "button",
            {
              type: "button",
              class: `seg-btn${state.shipDecision === "confirmed" ? " active-ok" : ""}`,
              onclick: () => {
                state.shipDecision = "confirmed";
                if (!isValidShipAddress(state.shipAddress)) state.editingShipAddress = true;
                renderCustomerBox();
                recalculate();
              },
            },
            "✓ Lieferadresse bestätigt",
          ),
          el(
            "button",
            {
              type: "button",
              class: `seg-btn${state.shipDecision === "clarify" ? " active-warn" : ""}`,
              onclick: () => {
                state.shipDecision = "clarify";
                renderCustomerBox();
                recalculate();
              },
            },
            "⚠ Lieferadresse klären",
          ),
        ),
        state.shipDecision === "clarify"
          ? el("div", { class: "note", style: "margin-top:4px" }, "Auftrag erhält in Xentral das Tag „Lieferadresse klären“ (vor Übergabe an Fulfiller prüfen).")
          : !state.shipDecision
            ? el("div", { class: "note", style: "margin-top:4px" }, "Bitte für den Versand kurz bestätigen oder auf „Lieferadresse klären“ setzen.")
            : null,
      );
    }

    setChildren(
      customerBox,
      el("div", {}, [c.salutation, c.firstName, c.lastName].filter(Boolean).join(" ")),
      emailNode,
      addrNode,
      decisionNode,
    );
  }

  function renderProjectSelector() {
    const missingProject = !state.projectId;
    projectGroup.classList.toggle("missing", missingProject);
    projectNote.style.display = missingProject ? "block" : "none";
    projectGroup.replaceChildren(
      ...selectableProjects.map((p) =>
        el(
          "button",
          {
            type: "button",
            class: `seg-btn${state.projectId === p.id ? " active" : ""}`,
            onclick: () => {
              state.projectId = p.id;
              renderProjectSelector();
              renderCustomerBox();
              recalculate();
            },
          },
          p.name,
        ),
      ),
    );
  }

  function renderRows() {
    linesBody.replaceChildren(
      ...state.rows.map((row, idx) => {
        const noteEl = row.note ? el("div", { class: "note", style: row.productId ? "display:none" : "" }, row.note) : null;
        const sel = productSelect(row, catalog, (selectedId) => {
          row.productId = selectedId;
          if (noteEl) noteEl.style.display = row.productId ? "none" : "";
          recalculate();
        });

        const priceInput = el("input", {
          type: "text",
          inputmode: "decimal",
          class: `price${Number.isNaN(row.gross) ? " invalid" : ""}`,
          value: row.rawPrice,
          title: "Bruttopreis laut Leasingvertrag (bei Bedarf anpassbar)",
          oninput: (e) => {
            row.rawPrice = e.target.value;
            row.gross = parseNumberInput(row.rawPrice);
            priceInput.classList.toggle("invalid", Number.isNaN(row.gross));
            recalculate();
          },
          onblur: () => {
            if (!Number.isNaN(row.gross)) {
              row.rawPrice = formatInputPrice(row.gross);
              priceInput.value = row.rawPrice;
            }
          },
        });

        const removeBtn = el(
          "button",
          {
            type: "button",
            class: "icon-btn",
            title: "Position entfernen",
            disabled: state.rows.length <= 1,
            onclick: () => {
              state.rows.splice(idx, 1);
              renderRows();
              recalculate();
            },
          },
          "✕",
        );

        return el(
          "tr",
          {},
          el(
            "td",
            {},
            el("div", {}, row.quantity > 1 ? `${row.quantity} × ${row.label}` : row.label),
            row.category ? el("div", { class: "cat" }, row.category) : null,
            sel,
            noteEl,
          ),
          el(
            "td",
            { class: "num" },
            el("div", { class: "price-wrap" }, priceInput, el("span", { class: "muted" }, "€"), removeBtn),
          ),
        );
      }),
    );
  }

  const addBtn = el(
    "button",
    {
      type: "button",
      class: "ghost-btn",
      onclick: () => {
        state.rows.push({
          kind: "accessory",
          label: "Zusatzposition",
          category: null,
          quantity: 1,
          gross: 0,
          rawPrice: "0,00",
          productId: "",
          candidates: [],
          note: null,
        });
        renderRows();
        recalculate();
      },
    },
    "+ Position hinzufügen",
  );

  renderProviderAndLessor();
  renderProjectSelector();
  renderCustomerBox();
  renderRows();
  recalculate();

  show(
    titleRef,
    el("div", { class: "muted" }, [order.bikeModel, order.frameSize && `Gr. ${order.frameSize}`, order.color, order.wheelSize, order.handoverDate && `Übernahme ${order.handoverDate}`].filter(Boolean).join(" · ")),
    existing ? el("div", { class: "warn" }, "Dieser Vorgang existiert bereits in Xentral (Kundenbestellnummer).") : null,
    staticWarnings.map((w) => el("div", { class: "warn" }, w)),

    el("h3", {}, "Projekt / Lagerzuordnung"),
    projectGroup,
    projectNote,

    el("h3", {}, "Leasinganbieter"),
    providerBox,

    el(
      "h3",
      {},
      el("span", {}, "Rechnung an (Leasinggeber)"),
      el(
        "a",
        {
          onclick: (e) => {
            e.preventDefault();
            state.editingAddress = !state.editingAddress;
            renderProviderAndLessor();
          },
        },
        "Adresse bearbeiten",
      ),
    ),
    lessorBox,

    el(
      "h3",
      {},
      el("span", {}, "Kunde / Lieferadresse"),
      el(
        "a",
        {
          onclick: (e) => {
            e.preventDefault();
            state.editingShipAddress = !state.editingShipAddress;
            renderCustomerBox();
          },
        },
        "Lieferadresse bearbeiten",
      ),
    ),
    customerBox,

    el("h3", {}, "Positionen (Portalpreise, anpassbar)"),
    el("table", {},
      linesBody,
      el("tfoot", {},
        el("tr", { class: "subtotal" }, el("td", {}, "Zwischensumme Positionen"), subtotalCell),
        el("tr", { class: "discount" }, el("td", {}, "Leasing-Rabatt ", discountInput, "%"), discountCell),
        el("tr", { class: "total" }, el("td", {}, "Summe brutto"), totalCell),
      ),
    ),
    addBtn,
    diffWarn,
    button,
  );
}

async function create(button) {
  const { order } = state.data;
  button.disabled = true;
  button.textContent = "Wird angelegt …";
  try {
    const sa = state.shipAddress;
    const updatedOrder = {
      ...order,
      customer: {
        ...order.customer,
        email: state.customerEmail,
        address: isValidShipAddress(sa)
          ? { street: sa.street.trim(), zipCode: sa.zipCode.trim(), city: sa.city.trim(), country: (sa.country || "DE").trim() }
          : null,
      },
    };
    const clarifyShippingAddress = isVersandProject() && state.shipDecision === "clarify";
    const result = await api("/leasing/create", {
      url: state.url,
      order: updatedOrder,
      projectId: state.projectId,
      clarifyShippingAddress,
      providerConfig: {
        name: state.providerName.trim(),
        discountPercent: state.discountPercent,
        documentAddress: state.docAddress,
      },
      lines: state.rows.map((r) => ({
        kind: r.kind,
        label: r.label,
        gross: r.gross,
        quantity: r.quantity,
        productId: r.productId,
      })),
    });
    show(
      el("div", { class: "ok" }, `Auftrag angelegt${result.orderId ? ` (Xentral-ID ${result.orderId})` : ""}.`),
      el("div", { class: "muted" }, `Vorgang ${order.portalReference} · ${eur(result.grossTotal)} · Projekt: ${result.projectName || state.projectId}`),
      el("div", { class: "muted" }, `Tags: ${result.tags.join(", ")}`),
      el("p", { class: "muted" }, "Nicht vergessen: Übergabe im Portal dokumentieren."),
    );
  } catch (err) {
    button.disabled = false;
    button.textContent = "Erneut versuchen";
    app.prepend(el("div", { class: "error" }, err.message));
  }
}

init();
