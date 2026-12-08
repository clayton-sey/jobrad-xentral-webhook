/**
 * Parst Leasing-Anfragen aus Typeform (Formular "Leasingformular", ID XoFRHsaH) –
 * sowohl aus Echtzeit-Webhooks (event_type = "form_response") als auch aus der Typeform Responses API.
 */
import crypto from "crypto";
import {
  JOBRAD_BASKET_NOTE,
  isJobradProvider,
  resolveAccessoryPreset,
  resolveBikePreset,
} from "./leasing-offer-catalog";

export interface OfferBikeDraft {
  sku: string;
  brandName: string;
  modelName: string;
  size: string;
  sizeCm: string;
  modelYear: string;
  bidexCode: string;
  categoryLabel: string;
  driveManufacturer: string;
  batteryCapacity: string;
  wheelSize: string;
  color: string;
  priceGross: number;
  listPriceGross: number;
}

export interface OfferAccessoryDraft {
  id: string;
  sku: string;
  typeformLabel: string;
  brandName: string;
  modelName: string;
  categoryLabel: string;
  bidexCode: string | null;
  jobradLeasable: boolean;
  includedInOffer: boolean; // bei JobRad fuer Koerbe automatisch false
  priceGross: number;
  listPriceGross: number;
}

export interface PortalMeta {
  bikeleasingUserId?: string;
  euroradToken?: string;
  leaseABikeOrderCode?: string;
  companyBikeQrUrl?: string;
  businessBikeQuickstart?: boolean;
  businessBikeEmployerId?: string;
  otherProviderName?: string;
  customerComment?: string;
}

export interface DeliveryDraft {
  mode: "pickup_hamburg" | "shipping_home" | "dealer_pickup";
  label: string;
  withShipping: boolean;
  shippingCostGross: number;
  dealerPartner?: string;
}

export interface JobradEligibilitySummary {
  checkedAt: string;
  registered: boolean;
  eligible: boolean;
  selfEmployed: boolean;
  portalLink?: string | null;
  minPriceGross?: number | null;
  maxPriceGross?: number | null;
  maxBikes?: number | null;
  preApprovalGranted?: boolean | null;
  policyLabels: string[];
}

export interface JobradOfferState {
  offerId?: string;          // JobRad UUID (fuer PUT / DELETE / GET)
  externalOfferId?: string;  // unsere eindeutige Referenz "cly-<id>"
  offerNumber?: string;      // z.B. "FHA-2601241"
  offerCode?: string;
  orderNumber?: string | null;
  statusCode?: string;       // "draft" | "order_journey_started" | "employer_decision_pending" | "jobrad_decision_pending" | "done" | "canceled"
  statusTextDe?: string;
  portalOfferUrl?: string | null;
  portalOfferPdfUrl?: string | null;
  portalOrderUrl?: string | null;
  infos?: string[];
  errors?: string[];
  eligibility?: JobradEligibilitySummary;
  sentAt?: string;
  lastSyncedAt?: string;
}

export interface LeasingInquiry {
  id: string;
  source: "typeform" | "manual";
  typeformResponseId?: string;
  formId?: string;
  submittedAt: string;
  updatedAt: string;
  status: "open" | "sent" | "archived";
  provider: string;
  customerType: "EMPLOYEE" | "SELF_EMPLOYED";
  customer: {
    firstName: string;
    lastName: string;
    email: string;
  };
  bike: OfferBikeDraft;
  accessories: OfferAccessoryDraft[];
  delivery: DeliveryDraft;
  deliveryDate: string; // YYYY-MM-DD
  notes: string;
  portalMeta: PortalMeta;
  jobrad?: JobradOfferState;
  manualPortalRef?: string;
  sentAt?: string;
}

// ─── Bekannte Feld-IDs aus Typeform XoFRHsaH ("Leasingformular") ───
const TF_IDS = {
  contactBlock: "22IvFzuu5aPi",
  firstName: "HcZkYATmLmyY",
  lastName: "dbMiNSfEMFL6",
  email: "bTuNu4ctUgV1",
  model: "3eYEd7u8JMA2",
  sizeActive: "kEwySKxCzzjD",
  sizeComfort: "uNyN5A63zYdc",
  accActive: "YcBIrXFkMcQv",
  accComfort: "V1ZEGmuHZ48q",
  provider: "V90ijmI1NoW8",
  bikeleasingUserId: "EA1ORshUrodl",
  euroradToken: "OXBS1sFJKDj6",
  leaseABikeCode: "ayK25cGAvjXL",
  companyBikeQr: "gXTsLMOLV8O6",
  businessBikeQuickstart: "8E3aIN1tYtwY",
  businessBikeEmployerId: "qLC59XSDVt9c",
  otherProvider: "PqO0TvosDbAx",
  deliveryMode: "VlUmBzUbvSZQ",
  dealerPartner: "noRZWPOllWhR",
  comment: "mQ8tEn7rgAXi",
} as const;

export function defaultDeliveryDate(fromDate = new Date()): string {
  const d = new Date(fromDate.getTime() + 14 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function extractAnswerValue(ans: any): any {
  if (!ans || typeof ans !== "object") return undefined;
  switch (ans.type) {
    case "text":
      return typeof ans.text === "string" ? ans.text.trim() : undefined;
    case "email":
      return typeof ans.email === "string" ? ans.email.trim() : undefined;
    case "boolean":
      return typeof ans.boolean === "boolean" ? ans.boolean : undefined;
    case "file_url":
      return typeof ans.file_url === "string" ? ans.file_url.trim() : undefined;
    case "url":
      return typeof ans.url === "string" ? ans.url.trim() : undefined;
    case "number":
      return typeof ans.number === "number" ? String(ans.number) : undefined;
    case "choice":
      return ans.choice?.label ?? ans.choice?.other ?? undefined;
    case "choices":
      return [
        ...(Array.isArray(ans.choices?.labels) ? ans.choices.labels : []),
        ...(ans.choices?.other ? [ans.choices.other] : []),
      ].filter(Boolean);
    case "contact_info":
      return ans.contact_info ?? undefined;
    default:
      return ans.text ?? ans.email ?? ans.file_url ?? ans.choice?.label ?? undefined;
  }
}

export function buildAccessoryDrafts(labels: string[], forJobrad: boolean): OfferAccessoryDraft[] {
  const seen = new Set<string>();
  const out: OfferAccessoryDraft[] = [];
  for (const rawLabel of labels) {
    const clean = String(rawLabel || "").trim();
    if (!clean) continue;
    const preset = resolveAccessoryPreset(clean);
    const dedupeKey = preset ? preset.sku : clean.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    if (preset) {
      out.push({
        id: crypto.randomUUID(),
        sku: preset.sku,
        typeformLabel: clean,
        brandName: preset.brandName,
        modelName: preset.modelName,
        categoryLabel: preset.categoryLabel,
        bidexCode: preset.bidexCode,
        jobradLeasable: preset.jobradLeasable,
        includedInOffer: forJobrad ? preset.jobradLeasable : true,
        priceGross: preset.priceGross,
        listPriceGross: preset.listPriceGross,
      });
    } else {
      out.push({
        id: crypto.randomUUID(),
        sku: "CLY10222",
        typeformLabel: clean,
        brandName: "Clayton",
        modelName: clean,
        categoryLabel: "Zubehör",
        bidexCode: "208050",
        jobradLeasable: true,
        includedInOffer: true,
        priceGross: 0,
        listPriceGross: 1,
      });
    }
  }
  return out;
}

export function parseDeliveryChoice(choiceLabel: string | undefined, dealerPartner: string | undefined): DeliveryDraft {
  const s = (choiceLabel ?? "").toLowerCase();
  if (s.includes("fachhändler") || s.includes("fachhaendler") || dealerPartner) {
    return {
      mode: "dealer_pickup",
      label: choiceLabel || "Lieferung & Montage bei einem Fachhändler",
      withShipping: true,
      shippingCostGross: 59,
      ...(dealerPartner ? { dealerPartner } : {}),
    };
  }
  if (s.includes("versand") || s.includes("hause") || s.includes("59")) {
    return {
      mode: "shipping_home",
      label: choiceLabel || "Standardversand nach Hause",
      withShipping: true,
      shippingCostGross: 59,
    };
  }
  return {
    mode: "pickup_hamburg",
    label: choiceLabel || "Abholung bei Clayton Bikes in Hamburg",
    withShipping: false,
    shippingCostGross: 0,
  };
}

export function computeInitialNotes(provider: string, accessories: OfferAccessoryDraft[], delivery: DeliveryDraft, portalMeta: PortalMeta): string {
  const parts: string[] = [];
  if (isJobradProvider(provider) && accessories.some(a => !a.jobradLeasable)) {
    parts.push(JOBRAD_BASKET_NOTE);
  }
  if (!isJobradProvider(provider) && delivery.dealerPartner) {
    parts.push(`Übergabe über Fachhändler: ${delivery.dealerPartner}`);
  }
  if (!isJobradProvider(provider) && portalMeta.customerComment) {
    // Kunden-Kommentar steht separat in portalMeta.customerComment, nicht blind ins Angebot schreiben
  }
  return parts.join("\n\n");
}

/**
 * Akzeptiert entweder ein komplettes Typeform-Webhook-Payload ({ event_type, form_response })
 * oder direkt ein einzelnes Response-Objekt aus GET /forms/{id}/responses.
 */
export function parseTypeformSubmission(payload: any): LeasingInquiry {
  const fr = payload?.form_response ?? payload;
  if (!fr || !Array.isArray(fr.answers)) {
    throw new Error("Ungültiges Typeform-Payload (form_response.answers fehlt).");
  }

  const defFields: Map<string, string> = new Map();
  for (const df of fr.definition?.fields ?? []) {
    if (df?.id && df?.title) defFields.set(String(df.id), String(df.title));
    for (const sf of df?.properties?.fields ?? []) {
      if (sf?.id && sf?.title) defFields.set(String(sf.id), String(sf.title));
    }
  }

  const byId = new Map<string, any>();
  const byTitle: Array<{ title: string; value: any; type: string }> = [];

  for (const ans of fr.answers) {
    const fid = String(ans?.field?.id ?? "");
    const val = extractAnswerValue(ans);
    if (fid) byId.set(fid, val);
    const title = (defFields.get(fid) ?? String(ans?.field?.ref ?? "")).toLowerCase();
    byTitle.push({ title, value: val, type: String(ans?.type ?? "") });
  }

  const findByTitle = (re: RegExp, type?: string) =>
    byTitle.find(x => re.test(x.title) && (!type || x.type === type))?.value;

  const contactObj = byId.get(TF_IDS.contactBlock);
  let firstName = String(
    byId.get(TF_IDS.firstName) ??
      contactObj?.first_name ??
      findByTitle(/first\s*name|vorname/i) ??
      "",
  ).trim();
  let lastName = String(
    byId.get(TF_IDS.lastName) ??
      contactObj?.last_name ??
      findByTitle(/last\s*name|nachname/i) ??
      "",
  ).trim();

  if (!firstName && !lastName) {
    const full = String(findByTitle(/name|kontakt/i) ?? "").trim();
    if (full) {
      const parts = full.split(/\s+/);
      firstName = parts.shift() ?? "";
      lastName = parts.join(" ");
    }
  }

  const email = String(
    byId.get(TF_IDS.email) ??
      contactObj?.email ??
      byTitle.find(x => x.type === "email")?.value ??
      findByTitle(/e-?mail/i) ??
      "",
  ).trim();

  const modelLabel = String(
    byId.get(TF_IDS.model) ??
      findByTitle(/clayton.*modell|modell ausw/i) ??
      "Clayton O2 - Active",
  );

  const sizeLabel = String(
    byId.get(TF_IDS.sizeActive) ??
      byId.get(TF_IDS.sizeComfort) ??
      findByTitle(/rahmengr/i) ??
      "",
  );

  const accRaw = [
    ...(Array.isArray(byId.get(TF_IDS.accActive)) ? byId.get(TF_IDS.accActive) : []),
    ...(Array.isArray(byId.get(TF_IDS.accComfort)) ? byId.get(TF_IDS.accComfort) : []),
  ];
  if (accRaw.length === 0) {
    for (const x of byTitle) {
      if (/zubeh/i.test(x.title) && Array.isArray(x.value)) accRaw.push(...x.value);
    }
  }

  const selectedProvider = String(
    byId.get(TF_IDS.provider) ??
      findByTitle(/leasing\s*anbieter|leasingpartner/i) ??
      "Jobrad",
  ).trim();

  const otherProviderName = String(
    byId.get(TF_IDS.otherProvider) ??
      findByTitle(/mit welchem leasinganbieter kooperiert/i) ??
      "",
  ).trim();

  const provider =
    /^andere$/i.test(selectedProvider) && otherProviderName
      ? otherProviderName
      : selectedProvider || "Jobrad";

  const portalMeta: PortalMeta = {};
  const blId = byId.get(TF_IDS.bikeleasingUserId) ?? findByTitle(/bikeleasing.*nutzer-?id/i);
  if (blId) portalMeta.bikeleasingUserId = String(blId).trim();

  const erTok = byId.get(TF_IDS.euroradToken) ?? findByTitle(/eurorad.*token/i);
  if (erTok) portalMeta.euroradToken = String(erTok).trim();

  const labCode = byId.get(TF_IDS.leaseABikeCode) ?? findByTitle(/lease a bike.*bestellcode/i);
  if (labCode) portalMeta.leaseABikeOrderCode = String(labCode).trim();

  const cbQr = byId.get(TF_IDS.companyBikeQr) ?? findByTitle(/company bike.*qr/i);
  if (cbQr) portalMeta.companyBikeQrUrl = String(cbQr).trim();

  const bbQs = byId.get(TF_IDS.businessBikeQuickstart) ?? findByTitle(/quickstart.*business bike/i);
  if (typeof bbQs === "boolean") portalMeta.businessBikeQuickstart = bbQs;

  const bbEmp = byId.get(TF_IDS.businessBikeEmployerId) ?? findByTitle(/arbeitgeber-?id/i);
  if (bbEmp) portalMeta.businessBikeEmployerId = String(bbEmp).trim();

  if (otherProviderName) portalMeta.otherProviderName = otherProviderName;

  const comment = byId.get(TF_IDS.comment) ?? findByTitle(/fragen|kommentare/i);
  if (comment) portalMeta.customerComment = String(comment).trim();

  const deliveryLabel = byId.get(TF_IDS.deliveryMode) ?? findByTitle(/zustellung|übergabe|uebergabe/i);
  const dealerPartner = byId.get(TF_IDS.dealerPartner) ?? findByTitle(/fachhändler ausw|fachhaendler ausw/i);
  const delivery = parseDeliveryChoice(
    deliveryLabel ? String(deliveryLabel) : undefined,
    dealerPartner ? String(dealerPartner) : undefined,
  );

  const bikePreset = resolveBikePreset(modelLabel, sizeLabel);
  const bike: OfferBikeDraft = {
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
  };

  const forJobrad = isJobradProvider(provider);
  const accessories = buildAccessoryDrafts(accRaw, forJobrad);
  const notes = computeInitialNotes(provider, accessories, delivery, portalMeta);

  const responseToken = String(fr.token ?? fr.response_id ?? payload?.event_id ?? crypto.randomUUID());
  const submittedAt = String(fr.submitted_at ?? new Date().toISOString());
  const id = `tf_${responseToken.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`;

  return {
    id,
    source: "typeform",
    typeformResponseId: responseToken,
    formId: String(fr.form_id ?? "XoFRHsaH"),
    submittedAt,
    updatedAt: new Date().toISOString(),
    status: "open",
    provider,
    customerType: "EMPLOYEE",
    customer: {
      firstName: firstName || "Unbekannt",
      lastName: lastName || "",
      email,
    },
    bike,
    accessories,
    delivery,
    deliveryDate: defaultDeliveryDate(new Date()),
    notes,
    portalMeta,
    ...(forJobrad ? { jobrad: { externalOfferId: `cly-${id}` } } : {}),
  };
}
