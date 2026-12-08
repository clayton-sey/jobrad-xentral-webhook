/**
 * Leasing-Angebots-Cockpit:
 * 1) Typeform-Webhook (/webhook/typeform) -> nimmt neue Leasing-Anfragen entgegen
 * 2) Chrome Side-Panel API (/leasing/offers/...) -> Vorschau, Bearbeiten, JobRad-API (Vorab-Check, Senden, Aendern, Stornieren)
 *    sowie KI-Formular-Autofill + 1-Klick-Kopierdaten fuer alle Nicht-API-Leasingportale.
 */
import express from "express";
import type { Request, Response } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  JOBRAD_BASKET_NOTE,
  OFFER_ACCESSORIES,
  OFFER_BIKES,
  PORTAL_DIRECTORY,
  findPortalDirectoryEntry,
  getLiveOfferCatalog,
  isJobradProvider,
  resolveBikePreset,
} from "./leasing-offer-catalog";
import {
  buildAccessoryDrafts,
  computeInitialNotes,
  defaultDeliveryDate,
  parseDeliveryChoice,
  parseTypeformSubmission,
} from "./typeform-parser";
import type { LeasingInquiry, OfferAccessoryDraft } from "./typeform-parser";
import {
  JobradApiError,
  cancelJobradOffer,
  checkJobradEligibility,
  createJobradOffer,
  getJobradOffer,
  isJobradConfigured,
  listRecentJobradOffers,
  mapJobradResponseToState,
  updateJobradOffer,
} from "./jobrad-connect";
import { callGeminiJson } from "./leasing-parsers";
import { round2 } from "./leasing-mapper";

// ─── Persistenter Store (JSON-Datei + Bidirektionaler Sync mit Chrome Extension Storage) ───

function getDataFilePath(): string {
  return process.env.INQUIRIES_DATA_FILE || path.join(__dirname, "data", "leasing-inquiries.json");
}

let memoryStore: Map<string, LeasingInquiry> | null = null;

function loadStore(): Map<string, LeasingInquiry> {
  if (memoryStore) return memoryStore;
  memoryStore = new Map();
  const file = getDataFilePath();
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item?.id) {
            if (item.bike?.color === "Silber") item.bike.color = "";
            memoryStore.set(String(item.id), item as LeasingInquiry);
          }
        }
      }
    }
  } catch (err) {
    console.warn("[offers] Konnte leasing-inquiries.json nicht lesen:", err);
  }
  return memoryStore;
}

function saveStore(): void {
  const store = loadStore();
  const file = getDataFilePath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const list = [...store.values()].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn("[offers] Konnte leasing-inquiries.json nicht speichern:", err);
  }
}

export function upsertInquiry(incoming: LeasingInquiry, overwriteExisting = false): LeasingInquiry {
  const store = loadStore();
  const existing = store.get(incoming.id);
  if (existing && !overwriteExisting) {
    return existing;
  }
  store.set(incoming.id, incoming);
  saveStore();
  return incoming;
}

export function listInquiries(): LeasingInquiry[] {
  return [...loadStore().values()].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
}

export function resetOfferStoreForTests(): void {
  memoryStore = new Map();
}

// ─── Typeform Webhook (/webhook/typeform) ───────────────────────────

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function verifyTypeformWebhook(req: Request): boolean {
  const secret = (process.env.TYPEFORM_WEBHOOK_SECRET || "").trim();
  const sigHeader = String(req.headers["typeform-signature"] ?? "").trim();
  const rawBody: Buffer | undefined = (req as any).rawBody;

  if (secret && sigHeader && rawBody) {
    const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("base64");
    if (safeEqualStr(sigHeader, expected)) return true;
  }

  const queryToken = String(req.query.token ?? "").trim();
  const allowedTokens = [
    process.env.TYPEFORM_WEBHOOK_TOKEN,
    process.env.LEASING_INTAKE_API_KEY,
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (queryToken && allowedTokens.some(t => safeEqualStr(queryToken, t.trim()))) {
    return true;
  }

  // Falls weder Secret noch API-Key gesetzt sind (nur lokale Entwicklung)
  if (!secret && allowedTokens.length === 0) return true;

  return false;
}

export const typeformWebhookRouter = express.Router();

typeformWebhookRouter.get("/", (_req: Request, res: Response) => {
  res.json({ ok: true, service: "Clayton Typeform Leasing Webhook" });
});

typeformWebhookRouter.post("/", (req: Request, res: Response) => {
  try {
    if (!verifyTypeformWebhook(req)) {
      res.status(401).json({ error: "Ungültige Typeform-Signatur oder fehlender Webhook-Token." });
      return;
    }
    // Typeform schickt bei Webhook-Tests teilweise event_type = "form_response"
    const inquiry = parseTypeformSubmission(req.body);
    const saved = upsertInquiry(inquiry, false);
    console.log(`[offers] Typeform inquiry stored: ${saved.id} (${saved.provider} · ${saved.customer.email})`);
    res.status(200).json({ ok: true, id: saved.id, provider: saved.provider });
  } catch (err: any) {
    console.error("[offers] Typeform webhook error:", err);
    res.status(400).json({ error: err?.message ?? "Typeform-Payload konnte nicht verarbeitet werden." });
  }
});

// ─── Chrome Side-Panel Router (/leasing/offers/...) ─────────────────

export const offersRouter = express.Router();

function extractOverrideJobradCreds(req: Request) {
  const clientId = String(req.headers["x-jobrad-client-id"] ?? "").trim();
  const clientSecret = String(req.headers["x-jobrad-client-secret"] ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

function extractTypeformToken(req: Request): string {
  return String(req.headers["x-typeform-token"] || req.body?.typeformToken || process.env.TYPEFORM_API_TOKEN || "").trim();
}

let lastAutoSyncAt = 0;
let cachedFormDef: { at: number; formId: string; fields: any[] } | null = null;

async function syncTypeformAndReconcileJobrad(
  tfToken: string,
  overrideJobradCreds?: { clientId: string; clientSecret: string },
  force = false,
): Promise<void> {
  if (!force && Date.now() - lastAutoSyncAt < 30_000) return;
  lastAutoSyncAt = Date.now();
  const store = loadStore();
  let changed = false;

  // Live-Xentral-Preise auch auf neue Typeform-Entwuerfe anwenden
  const liveCat = await getLiveOfferCatalog();
  const bikeBySku = new Map(liveCat.bikes.map((b) => [b.sku, b]));
  const accBySku = new Map(liveCat.accessories.map((a) => [a.sku, a]));

  // 1) Neue Typeform-Antworten ziehen (falls Token vorhanden)
  if (tfToken) {
    try {
      const formId = String(process.env.TYPEFORM_FORM_ID || "XoFRHsaH").trim();
      if (!cachedFormDef || cachedFormDef.formId !== formId || Date.now() - cachedFormDef.at > 30 * 60 * 1000) {
        const fRes = await fetch(`https://api.typeform.com/forms/${encodeURIComponent(formId)}`, {
          headers: { Authorization: `Bearer ${tfToken}` },
          signal: AbortSignal.timeout(8000),
        });
        if (fRes.ok) {
          const fJson: any = await fRes.json();
          if (Array.isArray(fJson?.fields)) {
            cachedFormDef = { at: Date.now(), formId, fields: fJson.fields };
          }
        }
      }

      const rRes = await fetch(
        `https://api.typeform.com/forms/${encodeURIComponent(formId)}/responses?page_size=25&completed=true`,
        {
          headers: { Authorization: `Bearer ${tfToken}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (rRes.ok) {
        const rJson: any = await rRes.json();
        for (const item of rJson?.items ?? []) {
          if (!Array.isArray(item?.answers) || item.answers.length === 0) continue;
          const parsed = parseTypeformSubmission({
            ...item,
            form_id: formId,
            ...(cachedFormDef ? { definition: { fields: cachedFormDef.fields } } : {}),
          });
          const lb = bikeBySku.get(parsed.bike.sku);
          if (lb) {
            parsed.bike.priceGross = lb.priceGross;
            parsed.bike.listPriceGross = lb.listPriceGross;
          }
          for (const a of parsed.accessories) {
            const la = accBySku.get(a.sku);
            if (la) {
              a.priceGross = la.priceGross;
              a.listPriceGross = la.listPriceGross;
            }
          }
          if (!store.has(parsed.id)) {
            store.set(parsed.id, parsed);
            changed = true;
          }
        }
      }
    } catch (err) {
      console.warn("[offers] Auto-Typeform-Sync Hinweis:", err);
    }
  }

  for (const inq of store.values()) {
    if (inq.bike?.color === "Silber") {
      inq.bike.color = "";
      changed = true;
    }
  }

  // 2) JobRad-Anfragen gegen echte JobRad-Angebote abgleichen (erkennt auch manuell im Portal erstellte Angebote!)
  if (isJobradConfigured() || overrideJobradCreds) {
    try {
      const recentOffers = await listRecentJobradOffers(50, overrideJobradCreds);
      const byExternalId = new Map<string, any>();
      const byEmail = new Map<string, any[]>();

      for (const o of recentOffers) {
        if (o?.externalOfferId && o.externalOfferId !== "n/a") {
          byExternalId.set(String(o.externalOfferId), o);
        }
        const em = String(o?.customerEmail ?? "").trim().toLowerCase();
        if (em) {
          const arr = byEmail.get(em) ?? [];
          arr.push(o);
          byEmail.set(em, arr);
        }
      }

      for (const inq of store.values()) {
        if (!isJobradProvider(inq.provider)) continue;
        const extKey = inq.jobrad?.externalOfferId || `cly-${inq.id}`;
        let matched = byExternalId.get(extKey);

        if (!matched && !inq.jobrad?.offerId) {
          const em = inq.customer.email.trim().toLowerCase();
          const candidates = byEmail.get(em) ?? [];
          const minTime = new Date(inq.submittedAt).getTime() - 48 * 3600 * 1000;
          const valid = candidates
            .filter((o) => {
              const t = o?.createdAt ? new Date(o.createdAt).getTime() : Infinity;
              return !Number.isFinite(minTime) || t >= minTime;
            })
            .sort((a, b) => {
              const aCanc = a?.status?.current?.code === "canceled" ? 1 : 0;
              const bCanc = b?.status?.current?.code === "canceled" ? 1 : 0;
              if (aCanc !== bCanc) return aCanc - bCanc;
              return String(b?.createdAt ?? "").localeCompare(String(a?.createdAt ?? ""));
            });
          matched = valid[0];
        } else if (!matched && inq.jobrad?.offerId) {
          matched = recentOffers.find((o) => String(o?.id) === inq.jobrad?.offerId);
        }

        if (matched) {
          const nextJr = mapJobradResponseToState(matched, inq.jobrad);
          const wasOpen = inq.status === "open";
          const prevStatus = inq.jobrad?.statusCode;
          const prevNum = inq.jobrad?.offerNumber;
          inq.jobrad = nextJr;
          if (inq.status === "open") {
            inq.status = "sent";
            inq.sentAt = matched.createdAt || new Date().toISOString();
          }
          if (wasOpen || prevStatus !== nextJr.statusCode || prevNum !== nextJr.offerNumber) {
            changed = true;
          }
        }
      }
    } catch (err) {
      console.warn("[offers] Auto-JobRad-Reconcile Hinweis:", err);
    }
  }

  if (changed) saveStore();
}

offersRouter.get("/", async (req: Request, res: Response) => {
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https");
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
  const token = process.env.TYPEFORM_WEBHOOK_TOKEN || process.env.LEASING_INTAKE_API_KEY || "";
  const webhookUrl = host
    ? `${proto}://${host}/webhook/typeform${token ? `?token=${encodeURIComponent(token)}` : ""}`
    : "";

  const overrideCreds = extractOverrideJobradCreds(req);
  const tfToken = extractTypeformToken(req);
  const force = req.query.force === "1";

  const [, liveCatalog] = await Promise.all([
    syncTypeformAndReconcileJobrad(tfToken, overrideCreds, force),
    getLiveOfferCatalog(),
  ]);

  res.json({
    inquiries: listInquiries(),
    catalog: {
      bikes: liveCatalog.bikes,
      accessories: liveCatalog.accessories,
      portals: PORTAL_DIRECTORY,
    },
    jobradConfigured: isJobradConfigured() || Boolean(overrideCreds),
    typeformSyncConfigured: Boolean(tfToken),
    webhookUrl,
  });
});

// Proxy fuer Company-Bike QR-Code Datei aus Typeform (benoetigt Typeform Bearer Auth)
offersRouter.get("/:id/qr", async (req: Request, res: Response) => {
  try {
    const inquiry = loadStore().get(String(req.params.id));
    const url = inquiry?.portalMeta?.companyBikeQrUrl;
    if (!url) { res.status(404).json({ error: "Kein QR-Code hinterlegt." }); return; }
    const tfToken = extractTypeformToken(req);
    const imgRes = await fetch(url, {
      headers: tfToken ? { Authorization: `Bearer ${tfToken}` } : {},
      signal: AbortSignal.timeout(10000),
    });
    if (!imgRes.ok) {
      res.status(imgRes.status).json({ error: `QR-Code konnte nicht von Typeform geladen werden (${imgRes.status}).` });
      return;
    }
    const ct = imgRes.headers.get("content-type") || "image/jpeg";
    const buf = Buffer.from(await imgRes.arrayBuffer());
    res.json({ ok: true, dataUrl: `data:${ct};base64,${buf.toString("base64")}` });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? "QR-Code Fehler" });
  }
});

// Stellt im Browser zwischengespeicherte Anfragen wieder her, falls der Railway-Container neu gestartet wurde
offersRouter.post("/sync-local", (req: Request, res: Response) => {
  const items = Array.isArray(req.body?.inquiries) ? req.body.inquiries : [];
  const store = loadStore();
  let restored = 0;
  for (const item of items) {
    if (item?.id && typeof item.id === "string" && !store.has(item.id) && item.customer && item.bike) {
      store.set(item.id, item as LeasingInquiry);
      restored++;
    }
  }
  if (restored > 0) saveStore();
  res.json({ ok: true, restored, inquiries: listInquiries() });
});

// Manuelle Anlage oder 1-Klick-Testanfrage zum sofortigen Ausprobieren
offersRouter.post("/manual", (req: Request, res: Response) => {
  const b = req.body ?? {};
  const preset = String(b.preset ?? "").toLowerCase();

  let provider = String(b.provider || "Jobrad").trim();
  let firstName = String(b.firstName || "Max").trim();
  let lastName = String(b.lastName || "Mustermann").trim();
  let email = String(b.email || "leo@clayton-bikes.com").trim();
  let modelLabel = String(b.modelName || "Clayton O2 - Comfort");
  let sizeLabel = String(b.size || "Medium (50)");
  let accLabels: string[] = Array.isArray(b.accessories)
    ? b.accessories.map(String)
    : ["Racktime Gepäckträger", "GPS Tracker", "ABUS Rahmenschloss + Kette", "Korb vorne"];
  let deliveryChoice = String(b.deliveryChoice || "Standardversand nach Hause | 59,00€");
  let dealerPartner = b.dealerPartner ? String(b.dealerPartner) : undefined;
  const portalMeta: LeasingInquiry["portalMeta"] = { ...(b.portalMeta ?? {}) };

  if (preset === "businessbike") {
    provider = "Business Bike";
    modelLabel = "Clayton O2 - Active";
    sizeLabel = "Large (60)";
    accLabels = ["Racktime Gepäckträger", "Front Gepäckträger", "Texlock orbit"];
    portalMeta.businessBikeQuickstart = true;
    portalMeta.businessBikeEmployerId = "BB-94821";
  } else if (preset === "bikeleasing") {
    provider = "Bikeleasing.de";
    modelLabel = "Clayton O2 - Active";
    sizeLabel = "Medium (54)";
    accLabels = ["Racktime Gepäckträger", "Brooks B67", "ABUS Goose 6206K"];
    portalMeta.bikeleasingUserId = "BL-773420";
  }

  const forJobrad = isJobradProvider(provider);
  const bikePreset = resolveBikePreset(modelLabel, sizeLabel);
  const accessories = buildAccessoryDrafts(accLabels, forJobrad);
  const delivery = parseDeliveryChoice(deliveryChoice, dealerPartner);
  const id = `man_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const now = new Date().toISOString();

  const inquiry: LeasingInquiry = {
    id,
    source: "manual",
    submittedAt: now,
    updatedAt: now,
    status: "open",
    provider,
    customerType: "EMPLOYEE",
    customer: { firstName, lastName, email },
    bike: {
      sku: bikePreset.sku,
      brandName: bikePreset.brandName,
      modelName: bikePreset.modelName,
      size: bikePreset.size,
      sizeCm: bikePreset.sizeCm,
      modelYear: bikePreset.modelYear,
      bidexCode: bikePreset.bidexCode,
      categoryLabel: bikePreset.categoryLabel,
      driveManufacturer: bikePreset.driveManufacturer,
      batteryCapacity: bikePreset.batteryCapacity,
      wheelSize: bikePreset.wheelSize,
      color: bikePreset.color,
      priceGross: bikePreset.priceGross,
      listPriceGross: bikePreset.listPriceGross,
    },
    accessories,
    delivery,
    deliveryDate: defaultDeliveryDate(),
    notes: computeInitialNotes(provider, accessories, delivery, portalMeta),
    portalMeta,
    ...(forJobrad ? { jobrad: { externalOfferId: `cly-${id}` } } : {}),
  };

  upsertInquiry(inquiry, true);
  res.json({ ok: true, inquiry });
});

// Optionaler Direkt-Import aus Typeform API + automatische Webhook-Registrierung
offersRouter.post("/import-typeform", async (req: Request, res: Response) => {
  try {
    const apiToken = String(req.body?.typeformToken || process.env.TYPEFORM_API_TOKEN || "").trim();
    const formId = String(req.body?.formId || process.env.TYPEFORM_FORM_ID || "XoFRHsaH").trim();
    const registerWebhook = Boolean(req.body?.registerWebhook);
    if (!apiToken) {
      res.status(400).json({ error: "Bitte einen Typeform Personal Access Token angeben." });
      return;
    }

    // Formular-Definition + letzte Antworten laden
    const [formRes, respRes] = await Promise.all([
      fetch(`https://api.typeform.com/forms/${encodeURIComponent(formId)}`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      }),
      fetch(`https://api.typeform.com/forms/${encodeURIComponent(formId)}/responses?page_size=25&completed=true`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      }),
    ]);

    if (!respRes.ok) {
      const txt = await respRes.text();
      res.status(respRes.status).json({ error: `Typeform-API-Fehler (${respRes.status}): ${txt.slice(0, 200)}` });
      return;
    }

    const formDef: any = formRes.ok ? await formRes.json() : null;
    const respJson: any = await respRes.json();
    const items: any[] = Array.isArray(respJson?.items) ? respJson.items : [];
    const store = loadStore();
    let imported = 0;

    for (const item of items) {
      if (!Array.isArray(item?.answers) || item.answers.length === 0) continue;
      const enriched = {
        ...item,
        form_id: formId,
        definition: formDef ? { fields: formDef.fields } : item.definition,
      };
      const parsed = parseTypeformSubmission(enriched);
      if (!store.has(parsed.id)) {
        store.set(parsed.id, parsed);
        imported++;
      }
    }
    if (imported > 0) saveStore();

    let webhookRegistered = false;
    if (registerWebhook) {
      const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https");
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
      const whToken = process.env.TYPEFORM_WEBHOOK_TOKEN || process.env.LEASING_INTAKE_API_KEY || "";
      if (host) {
        const targetUrl = `${proto}://${host}/webhook/typeform${whToken ? `?token=${encodeURIComponent(whToken)}` : ""}`;
        const whRes = await fetch(
          `https://api.typeform.com/forms/${encodeURIComponent(formId)}/webhooks/clayton-leasing`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bearer ${apiToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              url: targetUrl,
              enabled: true,
              verify_ssl: true,
              ...(process.env.TYPEFORM_WEBHOOK_SECRET ? { secret: process.env.TYPEFORM_WEBHOOK_SECRET } : {}),
            }),
          },
        );
        webhookRegistered = whRes.ok;
      }
    }

    res.json({ ok: true, imported, totalFetched: items.length, webhookRegistered, inquiries: listInquiries() });
  } catch (err: any) {
    console.error("[offers] import-typeform error:", err);
    res.status(500).json({ error: err?.message ?? "Typeform-Import fehlgeschlagen." });
  }
});

// Entwurf bearbeiten / Status aktualisieren
offersRouter.put("/:id", (req: Request, res: Response) => {
  const store = loadStore();
  const existing = store.get(String(req.params.id));
  if (!existing) {
    res.status(404).json({ error: "Anfrage nicht gefunden." });
    return;
  }

  const patch = req.body ?? {};
  const prevIsJobrad = isJobradProvider(existing.provider);
  const nextProvider = typeof patch.provider === "string" && patch.provider.trim() ? patch.provider.trim() : existing.provider;
  const nextIsJobrad = isJobradProvider(nextProvider);

  let accessories: OfferAccessoryDraft[] = Array.isArray(patch.accessories)
    ? patch.accessories.map((a: any) => ({
        id: String(a.id || crypto.randomUUID()),
        sku: String(a.sku || "CLY10222"),
        typeformLabel: String(a.typeformLabel || a.modelName || "Zubehör"),
        brandName: String(a.brandName || "Clayton"),
        modelName: String(a.modelName || "Zubehör"),
        categoryLabel: String(a.categoryLabel || "Zubehör"),
        bidexCode: a.bidexCode ? String(a.bidexCode) : null,
        jobradLeasable: Boolean(a.jobradLeasable ?? Boolean(a.bidexCode)),
        includedInOffer: Boolean(a.includedInOffer ?? true),
        priceGross: round2(Math.max(0, Number(a.priceGross) || 0)),
        listPriceGross: round2(Math.max(0.01, Number(a.listPriceGross) || Number(a.priceGross) || 1)),
      }))
    : existing.accessories;

  // Beim Wechsel zu/von JobRad Koerbe automatisch richtig setzen
  if (prevIsJobrad !== nextIsJobrad) {
    accessories = accessories.map(a =>
      !a.jobradLeasable ? { ...a, includedInOffer: nextIsJobrad ? false : true } : a,
    );
  }

  let notes = typeof patch.notes === "string" ? patch.notes : existing.notes;
  if (nextIsJobrad && accessories.some(a => !a.jobradLeasable) && !notes.includes("Körbe sind bei Jobrad")) {
    notes = notes.trim() ? `${notes.trim()}\n\n${JOBRAD_BASKET_NOTE}` : JOBRAD_BASKET_NOTE;
  }

  const updated: LeasingInquiry = {
    ...existing,
    provider: nextProvider,
    status: ["open", "sent", "archived"].includes(patch.status) ? patch.status : existing.status,
    customerType: patch.customerType === "SELF_EMPLOYED" ? "SELF_EMPLOYED" : (patch.customerType === "EMPLOYEE" ? "EMPLOYEE" : existing.customerType),
    customer: patch.customer
      ? {
          firstName: String(patch.customer.firstName ?? existing.customer.firstName).trim(),
          lastName: String(patch.customer.lastName ?? existing.customer.lastName).trim(),
          email: String(patch.customer.email ?? existing.customer.email).trim(),
        }
      : existing.customer,
    bike: patch.bike
      ? {
          ...existing.bike,
          ...patch.bike,
          priceGross: round2(Math.max(0.01, Number(patch.bike.priceGross ?? existing.bike.priceGross) || 2499)),
          listPriceGross: round2(
            Math.max(
              Number(patch.bike.priceGross ?? existing.bike.priceGross) || 2499,
              Number(patch.bike.listPriceGross ?? existing.bike.listPriceGross) || 2499,
            ),
          ),
        }
      : existing.bike,
    accessories,
    delivery: patch.delivery
      ? {
          ...existing.delivery,
          ...patch.delivery,
          withShipping: Boolean(patch.delivery.withShipping ?? existing.delivery.withShipping),
          shippingCostGross: round2(Math.max(0, Number(patch.delivery.shippingCostGross ?? existing.delivery.shippingCostGross) || 0)),
        }
      : existing.delivery,
    deliveryDate: typeof patch.deliveryDate === "string" && patch.deliveryDate ? patch.deliveryDate : existing.deliveryDate,
    notes,
    portalMeta: patch.portalMeta ? { ...existing.portalMeta, ...patch.portalMeta } : existing.portalMeta,
    ...(typeof patch.manualPortalRef === "string" ? { manualPortalRef: patch.manualPortalRef.trim() } : {}),
    ...(patch.status === "sent" && !existing.sentAt ? { sentAt: new Date().toISOString() } : {}),
    ...(nextIsJobrad && !existing.jobrad ? { jobrad: { externalOfferId: `cly-${existing.id}` } } : {}),
    updatedAt: new Date().toISOString(),
  };

  store.set(updated.id, updated);
  saveStore();
  res.json({ ok: true, inquiry: updated });
});

offersRouter.delete("/:id", (req: Request, res: Response) => {
  const store = loadStore();
  const existed = store.delete(String(req.params.id));
  if (existed) saveStore();
  res.json({ ok: true, deleted: existed });
});

// ─── JobRad Connect API Aktionen ────────────────────────────────────

offersRouter.post("/:id/jobrad/eligibility", async (req: Request, res: Response) => {
  try {
    const store = loadStore();
    const inquiry = store.get(String(req.params.id));
    if (!inquiry) { res.status(404).json({ error: "Anfrage nicht gefunden." }); return; }

    const email = String(req.body?.email || inquiry.customer.email || "").trim();
    const selfEmployed = (req.body?.customerType || inquiry.customerType) === "SELF_EMPLOYED";
    const eligibility = await checkJobradEligibility(email, selfEmployed, extractOverrideJobradCreds(req));

    inquiry.jobrad = {
      ...(inquiry.jobrad ?? { externalOfferId: `cly-${inquiry.id}` }),
      eligibility,
    };
    inquiry.updatedAt = new Date().toISOString();
    store.set(inquiry.id, inquiry);
    saveStore();

    res.json({ ok: true, eligibility, inquiry });
  } catch (err: any) {
    const status = err instanceof JobradApiError ? err.status : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: err?.message ?? "JobRad-Vorab-Check fehlgeschlagen." });
  }
});

offersRouter.post("/:id/jobrad/send", async (req: Request, res: Response) => {
  try {
    const store = loadStore();
    const inquiry = store.get(String(req.params.id));
    if (!inquiry) { res.status(404).json({ error: "Anfrage nicht gefunden." }); return; }

    const overrideCreds = extractOverrideJobradCreds(req);
    const existingOfferId = inquiry.jobrad?.offerId;
    const canUpdate = Boolean(existingOfferId && (!inquiry.jobrad?.statusCode || inquiry.jobrad.statusCode === "draft"));

    const jobradState = canUpdate
      ? await updateJobradOffer(existingOfferId!, inquiry, overrideCreds)
      : await createJobradOffer(inquiry, overrideCreds);

    inquiry.jobrad = jobradState;
    inquiry.status = "sent";
    inquiry.sentAt = inquiry.sentAt ?? new Date().toISOString();
    inquiry.updatedAt = new Date().toISOString();
    store.set(inquiry.id, inquiry);
    saveStore();

    console.log(`[offers] JobRad offer ${canUpdate ? "updated" : "created"}: ${jobradState.offerNumber} (${jobradState.offerId})`);
    res.json({ ok: true, mode: canUpdate ? "updated" : "created", inquiry });
  } catch (err: any) {
    console.error("[offers] JobRad send error:", err);
    const status = err instanceof JobradApiError ? err.status : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: err?.message ?? "JobRad-Angebot konnte nicht gesendet werden." });
  }
});

offersRouter.post("/:id/jobrad/refresh", async (req: Request, res: Response) => {
  try {
    const store = loadStore();
    const inquiry = store.get(String(req.params.id));
    if (!inquiry?.jobrad?.offerId) {
      res.status(400).json({ error: "Für diese Anfrage liegt noch keine JobRad-Angebots-ID vor." });
      return;
    }

    inquiry.jobrad = await getJobradOffer(inquiry.jobrad.offerId, inquiry.jobrad, extractOverrideJobradCreds(req));
    inquiry.updatedAt = new Date().toISOString();
    store.set(inquiry.id, inquiry);
    saveStore();
    res.json({ ok: true, inquiry });
  } catch (err: any) {
    const status = err instanceof JobradApiError ? err.status : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: err?.message ?? "JobRad-Status konnte nicht geladen werden." });
  }
});

offersRouter.post("/:id/jobrad/cancel", async (req: Request, res: Response) => {
  try {
    const store = loadStore();
    const inquiry = store.get(String(req.params.id));
    if (!inquiry?.jobrad?.offerId) {
      res.status(400).json({ error: "Für diese Anfrage liegt keine JobRad-Angebots-ID vor." });
      return;
    }

    const reason = req.body?.cancelReason || "other";
    inquiry.jobrad = await cancelJobradOffer(inquiry.jobrad.offerId, reason, inquiry.jobrad, extractOverrideJobradCreds(req));
    inquiry.updatedAt = new Date().toISOString();
    store.set(inquiry.id, inquiry);
    saveStore();
    res.json({ ok: true, inquiry });
  } catch (err: any) {
    const status = err instanceof JobradApiError ? err.status : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: err?.message ?? "JobRad-Stornierung fehlgeschlagen." });
  }
});

// ─── Universal KI-Formular-Autofill fuer alle Nicht-API-Leasingportale ───

export interface ScannedFormField {
  fieldId: string;
  tag: "input" | "select" | "textarea";
  type?: string;
  name?: string;
  id?: string;
  label?: string;
  placeholder?: string;
  section?: string;
  currentValue?: string;
  options?: Array<{ value: string; text: string }>;
}

export interface AutofillAssignment {
  fieldId: string;
  value: string;
  reason?: string;
}

function formatPriceForField(amount: number, field: ScannedFormField): string {
  const fixed = amount.toFixed(2);
  if (field.type === "number") return fixed;
  const hint = `${field.placeholder ?? ""} ${field.label ?? ""}`;
  if (/\d+\.\d{2}/.test(hint) && !/,/.test(hint)) return fixed;
  return fixed.replace(".", ",");
}

function pickSelectOption(options: Array<{ value: string; text: string }>, candidates: string[]): string | null {
  const norm = (s: string) =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").toLowerCase().trim();
  const validOpts = options.filter(o => o.value !== "" || norm(o.text).length > 0);
  for (const cand of candidates) {
    const nc = norm(cand);
    if (!nc) continue;
    const exact = validOpts.find(o => norm(o.text) === nc || norm(o.value) === nc);
    if (exact) return exact.value;
    const contains = validOpts.find(o => norm(o.text).includes(nc) || (nc.length >= 4 && nc.includes(norm(o.text)) && norm(o.text).length >= 3));
    if (contains) return contains.value;
  }
  return null;
}

/** Schneller deterministischer Fallback, falls Gemini nicht gesetzt oder ausgelastet ist */
export function buildHeuristicAutofillPlan(inquiry: LeasingInquiry, fields: ScannedFormField[]): AutofillAssignment[] {
  const out: AutofillAssignment[] = [];
  const portalCode =
    inquiry.portalMeta.bikeleasingUserId ||
    inquiry.portalMeta.euroradToken ||
    inquiry.portalMeta.leaseABikeOrderCode ||
    inquiry.portalMeta.businessBikeEmployerId ||
    "";

  for (const f of fields) {
    const hay = `${f.label ?? ""} ${f.placeholder ?? ""} ${f.name ?? ""} ${f.id ?? ""} ${f.section ?? ""}`.toLowerCase();
    const isSelect = f.tag === "select" && Array.isArray(f.options) && f.options.length > 0;

    const assign = (rawVal: string | null | undefined, reason: string, selectCandidates?: string[]) => {
      if (!rawVal && (!selectCandidates || selectCandidates.length === 0)) return false;
      if (isSelect) {
        const picked = pickSelectOption(f.options!, selectCandidates ?? (rawVal ? [rawVal] : []));
        if (picked != null) {
          out.push({ fieldId: f.fieldId, value: picked, reason });
          return true;
        }
        return false;
      }
      if (rawVal) {
        out.push({ fieldId: f.fieldId, value: rawVal, reason });
        return true;
      }
      return false;
    };

    //Zubehör-Zeilen im Heuristik-Modus nicht mit Bike-Feldern ueberschreiben
    if (/zubeh|accessory/i.test(f.section ?? "")) continue;

    if (/e-?mail/.test(hay)) {
      assign(inquiry.customer.email, "Kunden-E-Mail");
    } else if (/nutzer-?id|user-?id|bestellcode|order\s*code|token|arbeitgeber-?id|quickstart/i.test(hay) && portalCode) {
      assign(portalCode, "Portal-Code / ID");
    } else if (/vorname|first\s*name|firstname/.test(hay)) {
      assign(inquiry.customer.firstName, "Vorname");
    } else if (/nachname|familienname|last\s*name|lastname|surname/.test(hay)) {
      assign(inquiry.customer.lastName, "Nachname");
    } else if (/\bkundenname\b|\bvollständiger name\b|\bfull\s*name\b/.test(hay)) {
      assign(`${inquiry.customer.firstName} ${inquiry.customer.lastName}`.trim(), "Name");
    } else if (/antrieb|motor.*hersteller|drive/.test(hay)) {
      assign(inquiry.bike.driveManufacturer, "Motorhersteller", [inquiry.bike.driveManufacturer]);
    } else if (/akku|batterie|wattstunden|\bwh\b/.test(hay)) {
      assign(inquiry.bike.batteryCapacity, "Akkukapazität (Wh)");
    } else if (/marke|hersteller|brand|manufacturer/.test(hay)) {
      assign(inquiry.bike.brandName, "Marke", [inquiry.bike.brandName, "Clayton Bikes"]);
    } else if (/modelljahr|baujahr|model\s*year/.test(hay)) {
      assign(inquiry.bike.modelYear, "Modelljahr", [inquiry.bike.modelYear]);
    } else if (/modell|model\b|bezeichnung/.test(hay) && !/jahr/.test(hay)) {
      assign(inquiry.bike.modelName, "Modell");
    } else if (/rahmengr|rahmenh|frame\s*size|\bgröße\b|\bgroesse\b/.test(hay)) {
      assign(inquiry.bike.size, "Rahmengröße", [inquiry.bike.size, inquiry.bike.sizeCm, `${inquiry.bike.sizeCm} cm`, inquiry.bike.size.startsWith("Large") ? "L" : "M"]);
    } else if (/laufrad|radgröße|wheel\s*size|zoll/.test(hay)) {
      assign("28", "Laufradgröße", ['28"', "28 Zoll", "28"]);
    } else if (/farbe|color/.test(hay)) {
      if (inquiry.bike.color) assign(inquiry.bike.color, "Farbe", [inquiry.bike.color]);
    } else if (/typ|kategorie|fahrradtyp|radtyp|bike\s*type/.test(hay)) {
      assign("Pedelec", "Fahrradtyp", ["Pedelec", "E-Bike", "Pedelec bis 25", "City E-Bike", "Urban E-Bike"]);
    } else if (/uvp|listenpreis|list\s*price/.test(hay)) {
      assign(formatPriceForField(inquiry.bike.listPriceGross, f), "UVP brutto");
    } else if (/versandkosten|fracht|lieferkosten|shipping/.test(hay)) {
      assign(formatPriceForField(inquiry.delivery.withShipping ? inquiry.delivery.shippingCostGross : 0, f), "Versandkosten");
    } else if (/verkaufspreis|angebotspreis|kaufpreis|bruttopreis|preis/.test(hay)) {
      assign(formatPriceForField(inquiry.bike.priceGross, f), "Verkaufspreis brutto");
    } else if (/lieferdatum|übergabedatum|verfügbar|delivery\s*date/.test(hay)) {
      assign(
        f.type === "date"
          ? inquiry.deliveryDate
          : inquiry.deliveryDate.split("-").reverse().join("."),
        "Lieferdatum",
      );
    } else if (/notiz|bemerkung|hinweis|kommentar|notes/.test(hay) && inquiry.notes) {
      assign(inquiry.notes, "Angebotsnotiz");
    }
  }
  return out;
}

const AUTOFILL_SCHEMA = {
  type: "OBJECT",
  properties: {
    assignments: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          fieldId: { type: "STRING" },
          value: { type: "STRING" },
          reason: { type: "STRING", nullable: true },
        },
        required: ["fieldId", "value"],
      },
    },
  },
  required: ["assignments"],
};

offersRouter.post("/:id/autofill-plan", async (req: Request, res: Response) => {
  try {
    const store = loadStore();
    const inquiry = store.get(String(req.params.id));
    if (!inquiry) { res.status(404).json({ error: "Anfrage nicht gefunden." }); return; }

    const fields: ScannedFormField[] = Array.isArray(req.body?.fields) ? req.body.fields.slice(0, 120) : [];
    const pageUrl = String(req.body?.url ?? "");
    const pageTitle = String(req.body?.pageTitle ?? "");

    if (fields.length === 0) {
      res.status(400).json({ error: "Keine ausfüllbaren Formularfelder auf der aktuellen Seite gefunden." });
      return;
    }

    const validFieldMap = new Map(fields.map(f => [f.fieldId, f]));

    if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
      const assignments = buildHeuristicAutofillPlan(inquiry, fields);
      res.json({ ok: true, engine: "heuristic", assignments, portalInfo: findPortalDirectoryEntry(inquiry.provider) });
      return;
    }

    const offerSummary = {
      provider: inquiry.provider,
      customer: inquiry.customer,
      portalIdsAndCodes: inquiry.portalMeta,
      bike: inquiry.bike,
      includedAccessories: inquiry.accessories
        .filter(a => a.includedInOffer)
        .map((a, idx) => ({
          index: idx + 1,
          brandName: a.brandName,
          modelName: a.modelName,
          category: a.categoryLabel,
          priceGross: a.priceGross,
          listPriceGross: a.listPriceGross,
        })),
      delivery: inquiry.delivery,
      deliveryDateIso: inquiry.deliveryDate,
      deliveryDateDe: inquiry.deliveryDate.split("-").reverse().join("."),
      notes: inquiry.notes,
    };

    const prompt = `Du füllst das Händler-Angebotsformular eines Dienstrad-Leasingportals (${inquiry.provider}) mit den Daten einer Kundenanfrage von Clayton Bikes aus.

SEITE: ${pageTitle} (${pageUrl})

ANGEBOTSDATEN (JSON):
${JSON.stringify(offerSummary, null, 2)}

SICHTBARE FORMULARFELDER AUF DER SEITE (JSON):
${JSON.stringify(fields, null, 2)}

REGELN:
1. Gib in "assignments" NUR Felder zurück, für die in den Angebotsdaten ein klar passender Wert vorliegt. Lass Suchfelder der Portal-Navigation, Passwort-/Login-Felder, Rahmennummer/Seriennummer (noch unbekannt beim Angebot!) und unklare Felder weg!
2. Bei tag="select" MUSS "value" EXAKT einem "options[].value" aus der Optionsliste dieses Felds entsprechen (z.B. für Fahrradtyp Pedelec / E-Bike bis 25 km/h / City-E-Bike, Marke Clayton, Rahmengröße, Zubehörkategorie usw.). Wenn keine Option passt, Feld weglassen.
3. Bei Preisfeldern:
   - type="number": Punkt als Dezimaltrennzeichen (z.B. "2499.00" oder "69.00").
   - type="text": Deutsches Format mit Komma ohne Währungssymbol (z.B. "2499,00" oder "69,00"), sofern der Placeholder nicht explizit einen Punkt zeigt.
4. Wenn auf der Seite Zubehör-Zeilen (1, 2, 3...) sichtbar sind, fülle sie der Reihe nach mit "includedAccessories".
5. Portal-Spezialfelder wie Bikeleasing Nutzer-ID, Eurorad Token, Lease-a-Bike Bestellcode oder BusinessBike Arbeitgeber-ID stehen in "portalIdsAndCodes".`;

    try {
      const aiRes = await callGeminiJson(prompt, AUTOFILL_SCHEMA);
      const rawList: any[] = Array.isArray(aiRes?.assignments) ? aiRes.assignments : [];
      const assignments: AutofillAssignment[] = rawList
        .filter(a => typeof a?.fieldId === "string" && validFieldMap.has(a.fieldId) && typeof a?.value === "string")
        .map(a => ({
          fieldId: a.fieldId,
          value: a.value,
          ...(a.reason ? { reason: String(a.reason) } : {}),
        }));
      res.json({ ok: true, engine: "ai", assignments });
    } catch (aiErr) {
      console.warn("[offers] AI autofill failed, falling back to deterministic heuristic:", aiErr);
      const assignments = buildHeuristicAutofillPlan(inquiry, fields);
      res.json({ ok: true, engine: "heuristic", assignments });
    }
  } catch (err: any) {
    console.error("[offers] autofill-plan error:", err);
    res.status(500).json({ error: err?.message ?? "Autofill-Zuordnung fehlgeschlagen." });
  }
});
