// Popup: liest den sichtbaren Text des aktiven Portal-Tabs, zeigt eine Vorschau
// und legt nach Bestaetigung den Auftrag in Xentral an (ueber den jobrad-agent Server).
// Alle Werte werden per textContent gerendert (kein innerHTML mit Portaldaten).

const app = document.getElementById("app");
let state = { settings: null, url: null, data: null };

document.getElementById("open-options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c instanceof Node ? c : String(c));
  return e;
}
const eur = (n) => Number(n).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const show = (...nodes) => app.replaceChildren(...nodes);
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
    render();
  } catch (err) {
    message(err.message, "error");
  }
}

function productSelect(line, catalog) {
  const candidateIds = new Set(line.candidates.map((c) => c.id));
  const opt = (p) => el("option", { value: p.id, selected: p.id === line.productId }, `${p.name} (${p.number})`);
  const select = el(
    "select",
    { class: line.productId ? "" : "missing" },
    el("option", { value: "", selected: !line.productId }, "– Artikel wählen –"),
    line.candidates.length ? el("optgroup", { label: "Vorschläge" }, line.candidates.map(opt)) : null,
    el("optgroup", { label: "Alle Artikel" }, catalog.filter((p) => !candidateIds.has(p.id)).map(opt)),
  );
  return select;
}

function render() {
  const { order, provider, lines, catalog, warnings, existing } = state.data;
  const c = order.customer;
  const a = c.address;
  const d = provider.documentAddress;

  const selects = lines.map((l) => productSelect(l, catalog));
  const button = el("button", { onclick: () => create(selects, button) }, "Auftrag in Xentral anlegen");

  const gross = lines.reduce((s, l) => s + l.gross * l.quantity, 0);
  const discount = Math.round(gross * provider.discountPercent) / 100;

  const updateButton = () => {
    const missing = selects.some((s) => !s.value);
    selects.forEach((s) => s.classList.toggle("missing", !s.value));
    button.disabled = existing || missing;
    button.textContent = existing ? "Bereits in Xentral vorhanden" : missing ? "Bitte alle Artikel zuordnen" : "Auftrag in Xentral anlegen";
  };
  selects.forEach((s) => s.addEventListener("change", updateButton));

  show(
    el("div", { class: "ref" }, `${provider.name} · ${order.portalReference}`),
    el("div", { class: "muted" }, [order.bikeModel, order.color, order.wheelSize, order.handoverDate && `Übernahme ${order.handoverDate}`].filter(Boolean).join(" · ")),
    existing ? el("div", { class: "warn" }, "Dieser Vorgang existiert bereits in Xentral (Kundenbestellnummer).") : null,
    warnings.map((w) => el("div", { class: "warn" }, w)),

    el("h3", {}, "Kunde / Lieferadresse"),
    el("div", { class: "box" },
      el("div", {}, [c.salutation, c.firstName, c.lastName].filter(Boolean).join(" ")),
      el("div", { class: "muted" }, c.email),
      el("div", {}, a ? `${a.street}, ${a.zipCode} ${a.city} (${a.country})` : "– Adresse nicht erkannt –"),
    ),

    el("h3", {}, "Rechnung an (Leasinggeber)"),
    el("div", { class: "box" }, `${d.name}, ${d.street}, ${d.zipCode} ${d.city}`),

    el("h3", {}, "Positionen"),
    el("table", {},
      lines.map((l, i) =>
        el("tr", {},
          el("td", {},
            el("div", {}, l.label),
            l.category ? el("div", { class: "cat" }, l.category) : null,
            selects[i],
            l.note ? el("div", { class: "note" }, l.note) : null,
          ),
          el("td", { class: "num" }, l.quantity > 1 ? `${l.quantity} × ${eur(l.gross)}` : eur(l.gross)),
        ),
      ),
      el("tr", {}, el("td", {}, `Leasing-Rabatt ${provider.discountPercent} %`), el("td", { class: "num" }, eur(-discount))),
      el("tr", { class: "total" }, el("td", {}, "Summe brutto"), el("td", { class: "num" }, eur(gross - discount))),
    ),
    button,
  );
  updateButton();
}

async function create(selects, button) {
  const { order, lines } = state.data;
  button.disabled = true;
  button.textContent = "Wird angelegt …";
  try {
    const result = await api("/leasing/create", {
      url: state.url,
      order,
      lines: lines.map((l, i) => ({ kind: l.kind, label: l.label, gross: l.gross, quantity: l.quantity, productId: selects[i].value })),
    });
    show(
      el("div", { class: "ok" }, `Auftrag angelegt${result.orderId ? ` (Xentral-ID ${result.orderId})` : ""}.`),
      el("div", { class: "muted" }, `Vorgang ${order.portalReference} · ${eur(result.grossTotal)} · Tags: ${result.tags.join(", ")}`),
      el("p", { class: "muted" }, "Nicht vergessen: Übergabe im Portal dokumentieren."),
    );
  } catch (err) {
    button.disabled = false;
    button.textContent = "Erneut versuchen";
    app.prepend(el("div", { class: "error" }, err.message));
  }
}

init();
