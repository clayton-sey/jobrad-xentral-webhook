// Popup: liest den sichtbaren Text des aktiven Portal-Tabs, zeigt eine editierbare Vorschau
// (inkl. Live-Neuberechnung von Rabatt & Summe) und legt nach Bestaetigung den Auftrag in Xentral an.
// Alle Werte werden per textContent/DOM-Properties gerendert (kein innerHTML mit Portaldaten).

const app = document.getElementById("app");
let state = { settings: null, url: null, data: null, projectId: "", rows: [] };

document.getElementById("open-options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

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

/** Parst sowohl "2.499,00" / "79,5" als auch "2499.00" -> Zahl >= 0 oder NaN */
function parsePriceInput(raw) {
  const s = String(raw ?? "").trim().replace(/\s|€/g, "");
  if (!s) return NaN;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? round2(n) : NaN;
}

const show = (...nodes) => app.replaceChildren(...nodes.flat().filter(Boolean));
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

async function init() {
  const local = await fetch(chrome.runtime.getURL("config.local.json")).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const stored = await chrome.storage.local.get(["serverUrl", "apiKey"]);
  state.settings = {
    serverUrl: stored.serverUrl || local.serverUrl || "https://jobrad-xentral-webhook-production.up.railway.app",
    apiKey: stored.apiKey || local.apiKey || "",
  };
  if (!state.settings.serverUrl || !state.settings.apiKey) {
    return message("Bitte zuerst Server-URL und API-Schlüssel unter „Einstellungen“ hinterlegen.", "warn");
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\//.test(tab.url || "")) {
    return message("Bitte im Leasingportal die Detailseite des Vorgangs öffnen.", "warn");
  }
  state.url = tab.url;
  message("Seite wird ausgelesen …");
  try {
    const [{ result: text }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => document.body.innerText,
    });
    state.data = await api("/leasing/extract", { url: tab.url, text });
    state.projectId = state.data.suggestedProjectId || "";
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
    message(err.message, "error");
  }
}

function productSelect(row, catalog, onChange) {
  const candidateIds = new Set(row.candidates.map((c) => c.id));
  const opt = (p) => el("option", { value: p.id, selected: p.id === row.productId }, `${p.name} (${p.number})`);
  return el(
    "select",
    { class: row.productId ? "" : "missing", onchange: onChange },
    el("option", { value: "", selected: !row.productId }, "– Artikel wählen –"),
    row.candidates.length ? el("optgroup", { label: "Vorschläge" }, row.candidates.map(opt)) : null,
    el("optgroup", { label: "Alle Artikel" }, catalog.filter((p) => !candidateIds.has(p.id)).map(opt)),
  );
}

function render() {
  const { order, provider, catalog, projects = [], warnings, existing } = state.data;
  const c = order.customer;
  const a = c.address;
  const d = provider.documentAddress;

  // Leasing-Projekte fuer die 1-Klick-Auswahl ("Leasing Versand" / "Leasing Abholung")
  const leasingProjects = projects.filter((p) => /leasing/i.test(p.name) || /leasing/i.test(p.keyName));
  const selectableProjects = leasingProjects.length > 0 ? leasingProjects : projects;

  // Statische Warnungen ohne die alte Summenwarnung (die wird unten live berechnet)
  const staticWarnings = (warnings || []).filter((w) => !w.startsWith("Summe der Positionen"));

  const projectGroup = el("div", { class: "project-group" });
  const projectNote = el("div", { class: "note", style: "margin-top:4px;display:none" }, "Bitte Projekt für die Lagerzuordnung wählen.");
  const linesBody = el("tbody");
  const subtotalCell = el("td", { class: "num" });
  const discountCell = el("td", { class: "num" });
  const totalCell = el("td", { class: "num" });
  const diffWarn = el("div", { class: "warn", style: "display:none" });
  const button = el("button", { class: "primary", onclick: () => create(button) }, "Auftrag in Xentral anlegen");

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
              recalculate();
            },
          },
          p.name,
        ),
      ),
    );
  }

  function recalculate() {
    let grossSum = 0;
    let hasInvalidPrice = false;
    let hasMissingProduct = false;
    const hasMissingProject = !state.projectId;

    for (const row of state.rows) {
      if (!row.productId) hasMissingProduct = true;
      if (Number.isNaN(row.gross)) hasInvalidPrice = true;
      else grossSum += row.gross * row.quantity;
    }
    grossSum = round2(grossSum);
    const discount = round2(grossSum * (provider.discountPercent / 100));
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

    button.disabled = existing || hasMissingProject || hasMissingProduct || hasInvalidPrice || state.rows.length === 0;
    button.textContent = existing
      ? "Bereits in Xentral vorhanden"
      : hasMissingProject
        ? "Bitte Projekt auswählen"
        : hasInvalidPrice
          ? "Bitte gültige Preise eingeben"
          : hasMissingProduct
            ? "Bitte alle Artikel zuordnen"
            : "Auftrag in Xentral anlegen";
  }

  function renderRows() {
    linesBody.replaceChildren(
      ...state.rows.map((row, idx) => {
        const noteEl = row.note ? el("div", { class: "note", style: row.productId ? "display:none" : "" }, row.note) : null;
        const sel = productSelect(row, catalog, (e) => {
          row.productId = e.target.value;
          sel.classList.toggle("missing", !row.productId);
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
            row.gross = parsePriceInput(row.rawPrice);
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

  renderProjectSelector();
  renderRows();
  recalculate();

  show(
    el("div", { class: "ref" }, `${provider.name} · ${order.portalReference}`),
    el("div", { class: "muted" }, [order.bikeModel, order.color, order.wheelSize, order.handoverDate && `Übernahme ${order.handoverDate}`].filter(Boolean).join(" · ")),
    existing ? el("div", { class: "warn" }, "Dieser Vorgang existiert bereits in Xentral (Kundenbestellnummer).") : null,
    staticWarnings.map((w) => el("div", { class: "warn" }, w)),

    el("h3", {}, "Projekt / Lagerzuordnung"),
    projectGroup,
    projectNote,

    el("h3", {}, "Kunde / Lieferadresse"),
    el("div", { class: "box" },
      el("div", {}, [c.salutation, c.firstName, c.lastName].filter(Boolean).join(" ")),
      el("div", { class: "muted" }, c.email),
      el("div", {}, a ? `${a.street}, ${a.zipCode} ${a.city} (${a.country})` : "– Adresse nicht erkannt –"),
    ),

    el("h3", {}, "Rechnung an (Leasinggeber)"),
    el("div", { class: "box" }, `${d.name}, ${d.street}, ${d.zipCode} ${d.city}`),

    el("h3", {}, "Positionen (Portalpreise, anpassbar)"),
    el("table", {},
      linesBody,
      el("tfoot", {},
        el("tr", { class: "subtotal" }, el("td", {}, "Zwischensumme Positionen"), subtotalCell),
        el("tr", { class: "discount" }, el("td", {}, `Leasing-Rabatt ${provider.discountPercent} %`), discountCell),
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
    const result = await api("/leasing/create", {
      url: state.url,
      order,
      projectId: state.projectId,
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
