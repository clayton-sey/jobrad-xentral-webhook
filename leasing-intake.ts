/**
 * Leasing-Intake: Endpunkte fuer die Chrome-Erweiterung "An Xentral senden" (alle Leasinganbieter inkl. Jobrad).
 *
 *   POST /leasing/extract  { url, text }                                   -> Vorschau (Kunde, Positionen, KI-Artikel-Mapping)
 *   POST /leasing/create   { url, order, lines, projectId, providerConfig } -> legt den Xentral-Auftrag an
 *
 * Auth: Header "Authorization: Bearer <LEASING_INTAKE_API_KEY>"
 */
import express from "express";
import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { parseBusinessBike, parseWithAI, ParseError } from "./leasing-parsers";
import type { LeasingOrder, Portal } from "./leasing-parsers";
import { getCatalog, getProjects, mapOrder, aiMatchUnresolvedAccessories, checkOrder, norm, round2, DISCOUNT_SKU } from "./leasing-mapper";
import { XentralService } from "./xentral";
import { offersRouter } from "./leasing-offers";

export interface Provider {
  triggerTag: string;
  discountPercent: number;
  documentAddress: { name: string; street: string; zipCode: string; city: string; country: string };
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf8"));

function findPortal(url: unknown): Portal | null {
  if (typeof url !== "string") return null;
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    host = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  const portals: Portal[] = readJson("leasing-portals.json");
  return portals.find(p => host === p.domain || host.endsWith("." + p.domain)) ?? null;
}

function loadProviders(): Provider[] {
  return readJson("leasing-providers.json");
}

function matchProviderByName(name: string | undefined, providers: Provider[]): Provider | null {
  if (!name) return null;
  const target = norm(name);
  if (!target) return null;
  return (
    providers.find(p => norm(p.triggerTag) === target) ??
    providers.find(p => {
      const pn = norm(p.triggerTag);
      return pn.length >= 4 && (target.includes(pn) || pn.includes(target));
    }) ??
    null
  );
}

const xentral = () => new XentralService(process.env.XENTRAL_API_URL!, process.env.XENTRAL_API_TOKEN!);
const catalog = () => getCatalog(process.env.XENTRAL_API_URL!, process.env.XENTRAL_API_TOKEN!);
const projects = () => getProjects(process.env.XENTRAL_API_URL!, process.env.XENTRAL_API_TOKEN!);

// ─── Middleware ─────────────────────────────────────────────────────

function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && origin.startsWith("chrome-extension://")) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Jobrad-Client-Id, X-Jobrad-Client-Secret, X-Typeform-Token");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Vary", "Origin");
  }
  if (req.method === "OPTIONS") { res.sendStatus(204); return; }
  next();
}

function auth(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.LEASING_INTAKE_API_KEY;
  if (!expected) { res.status(503).json({ error: "LEASING_INTAKE_API_KEY ist auf dem Server nicht gesetzt." }); return; }
  const given = Buffer.from(req.headers.authorization ?? "");
  const want = Buffer.from(`Bearer ${expected}`);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    res.status(401).json({ error: "Nicht autorisiert – API-Schlüssel in den Erweiterungs-Einstellungen prüfen." });
    return;
  }
  next();
}

export const leasingRouter = express.Router();
leasingRouter.use(cors, auth);
leasingRouter.use("/offers", offersRouter);

// ─── 15-Minuten-Cache fuer KI-Extraktionen (spart erneute KI-Aufrufe beim Wieder-Oeffnen des Popups) ───

const EXTRACT_TTL_MS = 15 * 60 * 1000;
const extractCache = new Map<string, { at: number; order: LeasingOrder; lines: any[] }>();

function getCachedExtract(key: string) {
  const hit = extractCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > EXTRACT_TTL_MS) {
    extractCache.delete(key);
    return null;
  }
  return hit;
}

function setCachedExtract(key: string, order: LeasingOrder, lines: any[]) {
  if (extractCache.size >= 100) {
    const oldest = extractCache.keys().next().value;
    if (oldest) extractCache.delete(oldest);
  }
  extractCache.set(key, { at: Date.now(), order, lines });
}

// ─── POST /leasing/extract ──────────────────────────────────────────

leasingRouter.post("/extract", async (req: Request, res: Response) => {
  try {
    const { url, text } = req.body ?? {};
    if (typeof text !== "string" || text.length < 50) { res.status(400).json({ error: "Kein Seitentext erhalten." }); return; }
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) { res.status(400).json({ error: "Ungültige Seiten-URL." }); return; }

    const [products, projectList] = await Promise.all([catalog(), projects()]);
    const providers = loadProviders();
    const portal = findPortal(url);

    const cacheKey = crypto.createHash("sha256").update(`${url}\n${text}`).digest("hex");
    const cached = getCachedExtract(cacheKey);

    const isBusinessBikeHost = /(^|\.)businessbike\.de$/i.test(new URL(url).hostname);

    let order: LeasingOrder;
    let lines;
    if (cached) {
      order = structuredClone(cached.order);
      lines = structuredClone(cached.lines);
    } else if (portal?.parser === "businessbike" || (isBusinessBikeHost && !process.env.GEMINI_API_KEY)) {
      order = parseBusinessBike(text, portal?.provider ?? "Business Bike");
      lines = await aiMatchUnresolvedAccessories(mapOrder(order, products), products);
      setCachedExtract(cacheKey, order, lines);
    } else {
      try {
        order = await parseWithAI(text, portal?.provider ?? "", products);
        lines = mapOrder(order, products);
      } catch (aiErr) {
        if (!isBusinessBikeHost) throw aiErr;
        console.warn("[leasing] AI failed on BusinessBike, falling back to deterministic parser:", aiErr);
        order = parseBusinessBike(text, portal?.provider ?? "Business Bike");
        lines = mapOrder(order, products);
      }
      setCachedExtract(cacheKey, order, lines);
    }

    const matchedProvider =
      (portal ? providers.find(p => p.triggerTag === portal.provider) ?? null : null) ??
      matchProviderByName(order.detectedProvider, providers);

    if (matchedProvider) order.provider = matchedProvider.triggerTag;

    const existing = await xentral().findSalesOrderByCustomerOrderNumber(order.portalReference);

    // Nur wenn Versandkosten explizit im Portal stehen, "Leasing Versand" vorschlagen;
    // ohne Versandkosten bewusst leer lassen (muss im Popup aktiv gewaehlt werden).
    const hasShippingItem = lines.some(l => l.kind === "shipping");
    const suggestedProject = hasShippingItem
      ? projectList.find(p => /leasing.*versand/i.test(p.name) || p.keyName === "LEASING-VERSAND")?.id ?? null
      : null;

    const activeProvider = matchedProvider
      ? { name: matchedProvider.triggerTag, discountPercent: matchedProvider.discountPercent, documentAddress: matchedProvider.documentAddress }
      : null;

    console.log(`[leasing] extract ${activeProvider?.name ?? order.detectedProvider ?? "Unbekannt"} ${order.portalReference} (existing=${existing})`);
    res.json({
      order,
      provider: activeProvider,
      providers: providers.map(p => ({ name: p.triggerTag, discountPercent: p.discountPercent, documentAddress: p.documentAddress })),
      lines,
      catalog: products,
      projects: projectList,
      suggestedProjectId: suggestedProject,
      warnings: checkOrder(order, activeProvider?.documentAddress ?? null),
      existing,
    });
  } catch (err: any) {
    if (err instanceof ParseError) { res.status(422).json({ error: err.message }); return; }
    console.error("[leasing] extract error:", err);
    res.status(500).json({ error: err?.message ?? "Interner Fehler" });
  }
});

export const CLARIFY_ADDRESS_TAG = "Lieferadresse klären";
export const LEASING_FREITEXT = "Keine Rechnung im Sinne des § 14 UStG. Die Abrechnung erfolgt durch Gutschrift des Leasinggebers.";

// ─── POST /leasing/create ───────────────────────────────────────────

leasingRouter.post("/create", async (req: Request, res: Response) => {
  try {
    const { url, order, lines, projectId, providerConfig, clarifyShippingAddress } = (req.body ?? {}) as {
      url: unknown;
      order: LeasingOrder;
      lines: any[];
      projectId?: unknown;
      providerConfig?: { name?: unknown; discountPercent?: unknown; documentAddress?: any };
      clarifyShippingAddress?: unknown;
    };

    const providers = loadProviders();
    const portal = findPortal(url);
    const fallbackProvider = portal ? providers.find(p => p.triggerTag === portal.provider) ?? null : null;

    const providerName = typeof providerConfig?.name === "string" && providerConfig.name.trim()
      ? providerConfig.name.trim()
      : fallbackProvider?.triggerTag ?? "";
    const discountPercent = typeof providerConfig?.discountPercent === "number" && isFinite(providerConfig.discountPercent)
      ? providerConfig.discountPercent
      : fallbackProvider?.discountPercent ?? NaN;
    const docAddr = providerConfig?.documentAddress ?? fallbackProvider?.documentAddress ?? null;

    if (!providerName) { res.status(400).json({ error: "Bitte einen Leasinganbieter auswählen." }); return; }
    if (!isFinite(discountPercent) || discountPercent < 0 || discountPercent > 50) {
      res.status(400).json({ error: "Ungültiger Leasing-Rabatt (%)." }); return;
    }
    if (!docAddr?.name?.trim() || !docAddr?.street?.trim() || !docAddr?.zipCode?.trim() || !docAddr?.city?.trim()) {
      res.status(400).json({ error: "Rechnungsadresse des Leasinggebers ist unvollständig." }); return;
    }
    const cleanDocAddress = {
      name: String(docAddr.name).trim(),
      street: String(docAddr.street).trim(),
      zipCode: String(docAddr.zipCode).trim(),
      city: String(docAddr.city).trim(),
      country: String(docAddr.country || "DE").trim().toUpperCase().slice(0, 2),
    };

    const ref = order?.portalReference;
    const email = order?.customer?.email?.trim();
    if (typeof ref !== "string" || !ref) { res.status(400).json({ error: "Vorgangsnummer fehlt." }); return; }
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "Bitte eine gültige Kunden-E-Mail angeben." }); return;
    }
    if (!Array.isArray(lines) || lines.length === 0) { res.status(400).json({ error: "Keine Positionen." }); return; }

    const [products, projectList] = await Promise.all([catalog(), projects()]);
    const selectedProject = typeof projectId === "string" ? projectList.find(p => p.id === projectId) : undefined;
    if (!selectedProject) {
      res.status(400).json({ error: "Bitte ein gültiges Xentral-Projekt auswählen (Leasing Versand oder Leasing Abholung)." });
      return;
    }

    const byId = new Map(products.map(p => [p.id, p]));
    for (const l of lines) {
      if (typeof l?.productId !== "string" || !byId.has(l.productId)) { res.status(400).json({ error: `Kein gültiger Artikel für „${l?.label}“.` }); return; }
      if (typeof l.gross !== "number" || !isFinite(l.gross) || l.gross < 0) { res.status(400).json({ error: `Ungültiger Preis für „${l.label}“.` }); return; }
      if (!Number.isInteger(l.quantity) || l.quantity < 1) { res.status(400).json({ error: `Ungültige Menge für „${l.label}“.` }); return; }
    }

    const x = xentral();
    if (await x.findSalesOrderByCustomerOrderNumber(ref)) {
      res.status(409).json({ error: `Vorgang ${ref} existiert bereits in Xentral.` }); return;
    }

    // Positionen + Leasing-Rabatt (% vom Brutto-Gesamtbetrag)
    const lineItems = lines.map(l => ({ productId: l.productId as string, quantity: l.quantity as number, price: round2(l.gross) }));
    const grossTotal = lineItems.reduce((acc, l) => acc + l.price * l.quantity, 0);
    const discount = round2(grossTotal * (discountPercent / 100));
    if (discount > 0) {
      const discountProduct = products.find(p => p.number === DISCOUNT_SKU);
      if (!discountProduct) { res.status(500).json({ error: `Rabattartikel ${DISCOUNT_SKU} fehlt in Xentral.` }); return; }
      lineItems.push({ productId: discountProduct.id, quantity: 1, price: -discount });
    }

    const isAbholung = /abholung/i.test(selectedProject.name) || /abholung/i.test(selectedProject.keyName);
    const a = order.customer.address;
    const hasFullShipAddress = Boolean(a?.street?.trim() && a?.zipCode?.trim() && a?.city?.trim());
    // Bei Versand ohne gueltige Lieferadresse oder wenn explizit markiert -> Tag "Lieferadresse klären"
    const needsAddressClarification = !isAbholung && (Boolean(clarifyShippingAddress) || !hasFullShipAddress);

    const tags = [providerName];
    if (needsAddressClarification) tags.push(CLARIFY_ADDRESS_TAG);

    // Kunde suchen/anlegen
    const existingCustomer = await x.findCustomerByEmail(email);
    const customerId: string = existingCustomer
      ? String(existingCustomer.id)
      : await x.createCustomer(order.customer.firstName || "Unbekannt", order.customer.lastName || "Unbekannt", email);

    const customerFullName = `${order.customer.firstName ?? ""} ${order.customer.lastName ?? ""}`.trim() || "Kunde";
    const cleanCountry = (a?.country || "DE").trim().toUpperCase().slice(0, 2);

    // Bestaetigte Kunden-/Lieferadresse auch als Stammadresse (masterdata) im Xentral-Kundenkonto hinterlegen
    if (hasFullShipAddress && a && !needsAddressClarification) {
      await x.upsertCustomerMasterAddress(customerId, {
        name: customerFullName,
        street: a.street.trim(),
        zip: a.zipCode.trim(),
        city: a.city.trim(),
        country: cleanCountry,
      });
    }

    // Wichtig: Auch ohne Strasse/PLZ/Ort immer customerFullName setzen, damit Xentral niemals
    // die Rechnungsadresse der Leasingbank (z.B. JobRad Postfach) als Lieferadresse nutzt.
    const deviatingShipToAddress = hasFullShipAddress && a
      ? {
          name: customerFullName,
          street: a.street.trim(),
          zipCode: a.zipCode.trim(),
          city: a.city.trim(),
          country: cleanCountry,
          email,
        }
      : { name: customerFullName, country: "DE", email };

    const isLeasingProject = /leasing/i.test(selectedProject.name) || /leasing/i.test(selectedProject.keyName);

    const created = await x.createLeasingSalesOrder({
      customerId,
      lineItems,
      tags,
      projectId: selectedProject.id,
      customerOrderNumber: ref,
      internalDesignation: customerFullName,
      bodyOutroduction: isLeasingProject ? LEASING_FREITEXT : null,
      documentAddress: cleanDocAddress,
      deviatingShipToAddress,
    });

    console.log(`[leasing] created order ${created?.id} for ${providerName} ${ref} (project=${selectedProject.name})`);
    res.json({ ok: true, orderId: created?.id ?? null, customerId, projectName: selectedProject.name, grossTotal: round2(grossTotal - discount), discount, tags });
  } catch (err: any) {
    console.error("[leasing] create error:", err);
    res.status(500).json({ error: err?.message ?? "Interner Fehler" });
  }
});
