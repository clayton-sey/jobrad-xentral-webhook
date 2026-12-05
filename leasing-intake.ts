/**
 * Leasing-Intake: Endpunkte fuer die Chrome-Erweiterung "An Xentral senden".
 *
 *   POST /leasing/extract  { url, text }            -> Vorschau (Kunde, Positionen, Artikel-Zuordnung)
 *   POST /leasing/create   { url, order, lines }    -> legt den Xentral-Auftrag an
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
import { getCatalog, getProjects, mapOrder, checkOrder, round2, DISCOUNT_SKU } from "./leasing-mapper";
import { XentralService } from "./xentral";

interface Provider {
  triggerTag: string;
  discountPercent: number;
  documentAddress: { name: string; street: string; zipCode: string; city: string; country: string };
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf8"));

function findPortal(url: unknown): Portal | null {
  if (typeof url !== "string") return null;
  let host: string;
  try { host = new URL(url).hostname; } catch { return null; }
  const portals: Portal[] = readJson("leasing-portals.json");
  return portals.find(p => host === p.domain || host.endsWith("." + p.domain)) ?? null;
}

function findProvider(triggerTag: string): Provider | null {
  const providers: Provider[] = readJson("leasing-providers.json");
  return providers.find(p => p.triggerTag === triggerTag) ?? null;
}

const xentral = () => new XentralService(process.env.XENTRAL_API_URL!, process.env.XENTRAL_API_TOKEN!);
const catalog = () => getCatalog(process.env.XENTRAL_API_URL!, process.env.XENTRAL_API_TOKEN!);
const projects = () => getProjects(process.env.XENTRAL_API_URL!, process.env.XENTRAL_API_TOKEN!);

// ─── Middleware ─────────────────────────────────────────────────────

function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && origin.startsWith("chrome-extension://")) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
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

// ─── POST /leasing/extract ──────────────────────────────────────────

leasingRouter.post("/extract", async (req: Request, res: Response) => {
  try {
    const { url, text } = req.body ?? {};
    if (typeof text !== "string" || text.length < 50) { res.status(400).json({ error: "Kein Seitentext erhalten." }); return; }
    const portal = findPortal(url);
    if (!portal) { res.status(400).json({ error: "Diese Seite gehört zu keinem freigegebenen Leasingportal (leasing-portals.json)." }); return; }
    const provider = findProvider(portal.provider);
    if (!provider) { res.status(500).json({ error: `Anbieter „${portal.provider}“ fehlt in leasing-providers.json.` }); return; }

    const order = portal.parser === "businessbike"
      ? parseBusinessBike(text, provider.triggerTag)
      : await parseWithAI(text, provider.triggerTag);

    const [products, projectList, existing] = await Promise.all([
      catalog(),
      projects(),
      xentral().findSalesOrderByCustomerOrderNumber(order.portalReference),
    ]);
    const lines = mapOrder(order, products);

    // Nur wenn Versandkosten explizit im Portal stehen, "Leasing Versand" vorschlagen;
    // ohne Versandkosten bewusst leer lassen (muss im Popup aktiv gewaehlt werden).
    const hasShippingItem = lines.some(l => l.kind === "shipping");
    const suggestedProject = hasShippingItem
      ? projectList.find(p => /leasing.*versand/i.test(p.name) || p.keyName === "LEASING-VERSAND")?.id ?? null
      : null;

    console.log(`[leasing] extract ${provider.triggerTag} ${order.portalReference} (existing=${existing})`);
    res.json({
      order,
      provider: { name: provider.triggerTag, discountPercent: provider.discountPercent, documentAddress: provider.documentAddress },
      lines,
      catalog: products,
      projects: projectList,
      suggestedProjectId: suggestedProject,
      warnings: checkOrder(order, provider.documentAddress),
      existing,
    });
  } catch (err: any) {
    if (err instanceof ParseError) { res.status(422).json({ error: err.message }); return; }
    console.error("[leasing] extract error:", err);
    res.status(500).json({ error: err?.message ?? "Interner Fehler" });
  }
});

// ─── POST /leasing/create ───────────────────────────────────────────

leasingRouter.post("/create", async (req: Request, res: Response) => {
  try {
    const { url, order, lines, projectId } = (req.body ?? {}) as { url: unknown; order: LeasingOrder; lines: any[]; projectId?: unknown };
    const portal = findPortal(url);
    if (!portal) { res.status(400).json({ error: "Unbekanntes Portal." }); return; }
    const provider = findProvider(portal.provider);
    if (!provider) { res.status(500).json({ error: `Anbieter „${portal.provider}“ fehlt in leasing-providers.json.` }); return; }

    const ref = order?.portalReference;
    const email = order?.customer?.email;
    if (typeof ref !== "string" || !ref || typeof email !== "string" || !email) {
      res.status(400).json({ error: "Vorgangsnummer oder Kunden-E-Mail fehlt." }); return;
    }
    if (!Array.isArray(lines) || lines.length === 0) { res.status(400).json({ error: "Keine Positionen." }); return; }

    const [products, projectList] = await Promise.all([catalog(), projects()]);
    const selectedProject = typeof projectId === "string" ? projectList.find(p => p.id === projectId) : undefined;
    if (!selectedProject) {
      res.status(400).json({ error: "Bitte ein gültiges Xentral-Projekt auswählen (z. B. Leasing Versand oder Leasing Abholung)." });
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

    // Positionen + Leasing-Rabatt (wie leasing-agent: % vom Brutto-Gesamtbetrag)
    const lineItems = lines.map(l => ({ productId: l.productId as string, quantity: l.quantity as number, price: round2(l.gross) }));
    const grossTotal = lineItems.reduce((acc, l) => acc + l.price * l.quantity, 0);
    const discount = round2(grossTotal * (provider.discountPercent / 100));
    if (discount > 0) {
      const discountProduct = products.find(p => p.number === DISCOUNT_SKU);
      if (!discountProduct) { res.status(500).json({ error: `Rabattartikel ${DISCOUNT_SKU} fehlt in Xentral.` }); return; }
      lineItems.push({ productId: discountProduct.id, quantity: 1, price: -discount });
    }

    const tags = [provider.triggerTag, "Leasing-Processed"]; // Leasing-Processed -> leasing-agent fasst den Auftrag nicht nochmal an

    // Kunde suchen/anlegen
    const existingCustomer = await x.findCustomerByEmail(email);
    const customerId: string = existingCustomer
      ? String(existingCustomer.id)
      : await x.createCustomer(order.customer.firstName || "Unbekannt", order.customer.lastName || "Unbekannt", email);

    const customerFullName = `${order.customer.firstName ?? ""} ${order.customer.lastName ?? ""}`.trim() || "Kunde";
    const a = order.customer.address;
    const deviatingShipToAddress = a
      ? { name: customerFullName, street: a.street, zipCode: a.zipCode, city: a.city, country: a.country }
      : null;

    const created = await x.createLeasingSalesOrder({
      customerId,
      lineItems,
      tags,
      projectId: selectedProject.id,
      customerOrderNumber: ref,
      internalDesignation: customerFullName,
      documentAddress: provider.documentAddress,
      deviatingShipToAddress,
    });

    console.log(`[leasing] created order ${created?.id} for ${provider.triggerTag} ${ref} (project=${selectedProject.name})`);
    res.json({ ok: true, orderId: created?.id ?? null, customerId, projectName: selectedProject.name, grossTotal: round2(grossTotal - discount), discount, tags });
  } catch (err: any) {
    console.error("[leasing] create error:", err);
    res.status(500).json({ error: err?.message ?? "Interner Fehler" });
  }
});
