/**
 * Ordnet ausgelesene Leasing-Positionen den Xentral-Artikeln zu.
 * Unsichere Treffer bekommen productId=null + Vorschlaege, die im Popup ausgewaehlt werden.
 */
import { SkuMapper } from "./sku-mapper";
import type { LeasingOrder, LeasingItem } from "./leasing-parsers";

export interface CatalogProduct { id: string; number: string; name: string }
export interface XentralProject { id: string; name: string; keyName: string }

export interface MappedLine {
  kind: LeasingItem["kind"];
  label: string;
  category?: string;
  gross: number;
  quantity: number;
  productId: string | null;
  candidates: CatalogProduct[];
  note?: string;
}

export const SHIPPING_SKU = "CLY10191";
export const DISCOUNT_SKU = "CLY10192";

// Portal-Bezeichnung -> Xentral-Artikelname (bei Bedarf ergaenzen)
const ALIASES: Record<string, string> = {
  "Stem Tracker (fest verbaut)": "GPS-Tracker",
  "Stem Tracker": "GPS-Tracker",
  "Abus Iven Chain 8210": "Abus Kettenschloss Iven Chain",
  "Brooks B67": "Brooks B67, Brown - Einzelpreis",
  "Clayton Front Gepäckträger": "Front Gepäckträger",
  "Frontgepäckträger": "Front Gepäckträger",
  "Gepäckträger vorne": "Front Gepäckträger",
  "Gepäckträger hinten": "Racktime Gepäckträger",
  "Clayton Gepäckträger hinten": "Racktime Gepäckträger",
  "Clayton verstellbarer Vorbau": "Lenkererhöhung",
  "verstellbarer Vorbau": "Lenkererhöhung",
};

// ─── Katalog (10 Minuten Cache) ─────────────────────────────────────

let cache: { at: number; products: CatalogProduct[] } | null = null;

export async function getCatalog(xentralUrl: string, xentralToken: string): Promise<CatalogProduct[]> {
  if (cache && Date.now() - cache.at < 10 * 60 * 1000) return cache.products;
  const raw = await new SkuMapper(xentralUrl, xentralToken).getXentralProducts();
  const products = raw
    .filter((p: any) => p?.id != null && p?.name)
    .map((p: any) => ({ id: String(p.id), number: String(p.number ?? ""), name: String(p.name) }));
  if (products.length === 0) throw new Error("Xentral-Artikelliste ist leer – API-Zugang prüfen.");
  cache = { at: Date.now(), products };
  return products;
}

let projectCache: { at: number; projects: XentralProject[] } | null = null;

export async function getProjects(xentralUrl: string, xentralToken: string): Promise<XentralProject[]> {
  if (projectCache && Date.now() - projectCache.at < 10 * 60 * 1000) return projectCache.projects;
  const res = await fetch(`${xentralUrl}/api/v1/projects?page[size]=50&page[number]=1`, {
    headers: { Authorization: "Bearer " + xentralToken, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Xentral-Projekte konnten nicht geladen werden (${res.status}).`);
  const json: any = await res.json();
  const all: XentralProject[] = (json.data ?? [])
    .filter((p: any) => p?.id != null && p?.name)
    .map((p: any) => ({ id: String(p.id), name: String(p.name), keyName: String(p.keyName ?? "") }));
  // Leasing-Projekte nach vorne sortieren
  const leasingFirst = [
    ...all.filter(p => /leasing/i.test(p.name) || /leasing/i.test(p.keyName)),
    ...all.filter(p => !(/leasing/i.test(p.name) || /leasing/i.test(p.keyName))),
  ];
  projectCache = { at: Date.now(), projects: leasingFirst };
  return leasingFirst;
}

// ─── Matching ───────────────────────────────────────────────────────

export const norm = (str: string) =>
  str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

const tokens = (str: string) =>
  new Set(str.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(t => t.length >= 2));

function topCandidates(label: string, catalog: CatalogProduct[], n = 5): CatalogProduct[] {
  const lt = tokens(label);
  return catalog
    .map(p => {
      const pt = tokens(p.name);
      let hits = 0;
      for (const t of lt) if (pt.has(t)) hits++;
      return { p, score: hits / Math.max(lt.size, 1) };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.name.length - b.p.name.length)
    .slice(0, n)
    .map(x => x.p);
}

const SIZE_WORDS: Record<string, string> = { s: "small", m: "medium", l: "large", xl: "xlarge" };

function matchBike(order: LeasingOrder, catalog: CatalogProduct[]) {
  // "Clayton Bikes Clayton O2 - Active" -> "Clayton O2 - Active"
  const model = order.bikeModel.replace(/^Clayton Bikes\s+/i, "").trim();
  const nm = norm(model);
  const variants = catalog.filter(p => norm(p.name).startsWith(nm) && norm(p.name) !== nm);

  if (variants.length > 0) {
    if (order.frameSize) {
      const fs = order.frameSize.trim().toLowerCase();
      const wanted = [SIZE_WORDS[fs], fs.replace(/\s*cm$/, "")].filter(Boolean) as string[];
      const hit = variants.filter(v => wanted.some(w => new RegExp(`\\b${w}\\b|\\(${w}\\)`, "i").test(v.name)));
      if (hit.length === 1) return { productId: hit[0]!.id, candidates: variants };
    }
    if (variants.length === 1) return { productId: variants[0]!.id, candidates: variants };
    return {
      productId: null,
      candidates: variants,
      note: order.frameSize
        ? `Rahmengröße „${order.frameSize}“ nicht eindeutig – bitte auswählen.`
        : "Rahmengröße steht nicht im Portal – bitte Variante auswählen.",
    };
  }
  const exact = catalog.find(p => norm(p.name) === nm);
  if (exact) return { productId: exact.id, candidates: [exact] };
  return { productId: null, candidates: topCandidates(model, catalog), note: "Modell nicht gefunden – bitte auswählen." };
}

function matchAccessory(label: string, catalog: CatalogProduct[]) {
  const name = ALIASES[label] ?? label;
  const nn = norm(name);

  const exact = catalog.filter(p => p.name === name || norm(p.name) === nn);
  // Wie bei Jobrad: E-Bike-Bundle-Variante bevorzugen
  const bundle = catalog.find(p => norm(p.name).startsWith(nn) && /- E-Bike Bundle$/.test(p.name));
  if (bundle) return { productId: bundle.id, candidates: [bundle, ...exact] };
  if (exact.length > 0) return { productId: exact[0]!.id, candidates: exact };

  const contains = nn.length >= 5 ? catalog.filter(p => norm(p.name).includes(nn)) : [];
  if (contains.length === 1) return { productId: contains[0]!.id, candidates: contains };

  const candidates = contains.length > 1 ? contains.slice(0, 5) : topCandidates(name, catalog);
  return { productId: null, candidates, note: "Kein eindeutiger Artikel – bitte auswählen." };
}

export function mapOrder(order: LeasingOrder, catalog: CatalogProduct[]): MappedLine[] {
  const shipping = catalog.find(p => p.number === SHIPPING_SKU);
  return order.items.map(item => {
    const base = { kind: item.kind, label: item.name, ...(item.category ? { category: item.category } : {}), gross: item.gross, quantity: item.quantity };
    if (item.kind === "shipping") {
      return shipping
        ? { ...base, productId: shipping.id, candidates: [shipping] }
        : { ...base, productId: null, candidates: [], note: `Versandartikel ${SHIPPING_SKU} fehlt in Xentral.` };
    }
    const m = item.kind === "bike" ? matchBike(order, catalog) : matchAccessory(item.name, catalog);
    return { ...base, ...m };
  });
}

// ─── Plausibilitaet ─────────────────────────────────────────────────

export function checkOrder(order: LeasingOrder, documentAddress: { name: string; zipCode: string }): string[] {
  const warnings: string[] = [];
  const sum = order.items.reduce((acc, i) => acc + i.gross * i.quantity, 0);
  if (order.totalGross != null && Math.abs(sum - order.totalGross) > 0.01) {
    warnings.push(`Summe der Positionen (${sum.toFixed(2)} €) weicht vom Gesamtpreis im Portal (${order.totalGross.toFixed(2)} €) ab.`);
  }
  if (!order.customer.address) warnings.push("Lieferadresse des Kunden konnte nicht gelesen werden.");
  const la = order.lessor?.address;
  if (la && la.zipCode !== documentAddress.zipCode) {
    warnings.push(`Leasinggeber im Portal: ${order.lessor!.raw} – Rechnungsadresse aus leasing-providers.json: ${documentAddress.name}, ${documentAddress.zipCode}. Bitte prüfen.`);
  }
  return warnings;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
