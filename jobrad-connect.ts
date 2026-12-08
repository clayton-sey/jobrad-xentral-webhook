/**
 * JobRad Connect Dealer Offer API v2.1.1 Client
 * - OAuth2 Client Credentials gegen https://id.jobrad.org/realms/external/protocol/openid-connect/token (scope: dealer-api)
 * - Vorab-Check (Eligibility & Arbeitgeber-Leasingregeln / LRV): POST /v2/employees/eligibility-checks/leasing
 * - Angebot anlegen (synchron, liefert FHA-Nummer): POST /v2/offers
 * - Angebot nachtraeglich aendern (solange Status "draft"): PUT /v2/offers/{id}
 * - Angebot stornieren: DELETE /v2/offers/{id}
 * - Live-Status abrufen: GET /v2/offers/{id}
 */
import type { JobradEligibilitySummary, JobradOfferState, LeasingInquiry } from "./typeform-parser";
import { round2 } from "./leasing-mapper";

const DEFAULT_TOKEN_URL = "https://id.jobrad.org/realms/external/protocol/openid-connect/token";
const DEFAULT_CONNECT_URL = "https://connect.jobrad.org";

export class JobradApiError extends Error {
  status: number;
  details: string[];
  constructor(message: string, status: number, details: string[] = []) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export interface JobradCredentials {
  clientId: string;
  clientSecret: string;
}

let tokenCache: { key: string; token: string; expiresAt: number } | null = null;

export function getJobradCredentials(override?: Partial<JobradCredentials>): JobradCredentials | null {
  const clientId = (override?.clientId || process.env.JOBRAD_CLIENT_ID || "").trim();
  const clientSecret = (override?.clientSecret || process.env.JOBRAD_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function isJobradConfigured(): boolean {
  return Boolean(getJobradCredentials());
}

async function getAccessToken(creds: JobradCredentials, forceRefresh = false): Promise<string> {
  const cacheKey = `${creds.clientId}:${creds.clientSecret.slice(0, 8)}`;
  if (!forceRefresh && tokenCache && tokenCache.key === cacheKey && Date.now() < tokenCache.expiresAt) {
    return tokenCache.token;
  }

  const tokenUrl = process.env.JOBRAD_OAUTH_TOKEN_URL || DEFAULT_TOKEN_URL;
  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(12000),
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      scope: "dealer-api",
    }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new JobradApiError(
      `JobRad-OAuth fehlgeschlagen (${res.status}). Bitte JOBRAD_CLIENT_ID / JOBRAD_CLIENT_SECRET prüfen.`,
      res.status,
      txt ? [txt.slice(0, 300)] : [],
    );
  }

  const json: any = await res.json();
  if (!json?.access_token) {
    throw new JobradApiError("JobRad-OAuth hat kein access_token geliefert.", 502);
  }
  const expiresInSec = typeof json.expires_in === "number" ? json.expires_in : 300;
  tokenCache = {
    key: cacheKey,
    token: String(json.access_token),
    expiresAt: Date.now() + Math.max(30, expiresInSec - 45) * 1000,
  };
  return tokenCache.token;
}

function parseJobradError(status: number, bodyText: string): JobradApiError {
  try {
    const parsed = JSON.parse(bodyText);
    const errs: any[] = Array.isArray(parsed?.errors) ? parsed.errors : [];
    if (errs.length > 0) {
      const messages = errs.map(e => {
        const de = e?.translations?.de || e?.message || e?.code || "Unbekannter Fehler";
        return e?.field ? `${de} (Feld: ${e.field})` : String(de);
      });
      return new JobradApiError(messages.join(" · "), status, messages);
    }
    if (parsed?.message) return new JobradApiError(String(parsed.message), status);
  } catch {
    // ignore JSON parse failure
  }
  return new JobradApiError(`JobRad-API-Fehler (${status}): ${bodyText.slice(0, 240) || "Keine Details"}`, status);
}

async function jobradFetch(
  path: string,
  init: { method?: string; body?: any } = {},
  overrideCreds?: Partial<JobradCredentials>,
): Promise<any> {
  const creds = getJobradCredentials(overrideCreds);
  if (!creds) {
    throw new JobradApiError(
      "JobRad-API-Zugangsdaten (JOBRAD_CLIENT_ID / JOBRAD_CLIENT_SECRET) fehlen auf dem Server.",
      503,
    );
  }
  const baseUrl = (process.env.JOBRAD_CONNECT_URL || DEFAULT_CONNECT_URL).replace(/\/+$/, "");

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken(creds, attempt > 0);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";

    const res = await fetch(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers,
      signal: AbortSignal.timeout(20000),
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });

    if (res.status === 401 && attempt === 0) continue;
    if (res.status === 204) return null;

    const text = await res.text();
    if (!res.ok) throw parseJobradError(res.status, text);
    return text ? JSON.parse(text) : null;
  }
  throw new JobradApiError("JobRad-Authentifizierung nach Wiederholung fehlgeschlagen.", 401);
}

function berlinTodayIso(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find(p => p.type === "year")?.value ?? "2026";
  const m = parts.find(p => p.type === "month")?.value ?? "01";
  const d = parts.find(p => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function normalizeDeliveryDateIso(dateStr: string | undefined): string {
  const today = berlinTodayIso();
  const clean = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr ?? "").trim()) ? String(dateStr).trim() : today;
  const effective = clean < today ? today : clean;
  return `${effective}T12:00:00.000Z`;
}

export function buildJobradOfferPayload(inquiry: LeasingInquiry, isUpdate = false): Record<string, any> {
  const customerName = `${inquiry.customer.firstName || ""} ${inquiry.customer.lastName || ""}`.trim() || "Kunde";
  const customerEmail = (inquiry.customer.email || "").trim();
  if (!customerEmail) throw new JobradApiError("Kunden-E-Mail fehlt.", 400);

  const bikeSell = round2(Math.max(0.01, Number(inquiry.bike.priceGross) || 0));
  const bikeList = round2(Math.max(bikeSell, Number(inquiry.bike.listPriceGross) || bikeSell));

  const product: Record<string, any> = {
    bidexCode: String(inquiry.bike.bidexCode || "123010").trim(),
    brandName: String(inquiry.bike.brandName || "Clayton").trim(),
    modelName: String(inquiry.bike.modelName || "Clayton O2").trim().slice(0, 128),
    modelYear: /^\d{4}$/.test(String(inquiry.bike.modelYear || "")) ? String(inquiry.bike.modelYear) : "2026",
    color: inquiry.bike.color ? String(inquiry.bike.color).trim().slice(0, 64) : null,
    size: inquiry.bike.size ? String(inquiry.bike.size).trim().slice(0, 64) : null,
    driveManufacturer: inquiry.bike.driveManufacturer ? String(inquiry.bike.driveManufacturer).trim() : "Bafang",
    batteryCapacity: String(inquiry.bike.batteryCapacity || "360").replace(/[^0-9]/g, "") || "360",
    priceGross: bikeSell,
    listPriceGross: bikeList,
  };

  const accessory = (inquiry.accessories || [])
    .filter(a => a.includedInOffer && a.jobradLeasable && a.bidexCode && /^[0-9]{6}$/.test(a.bidexCode))
    .map(a => {
      const sell = round2(Math.max(0, Number(a.priceGross) || 0));
      const list = round2(Math.max(sell, Number(a.listPriceGross) || 0, 0.01));
      return {
        bidexCode: a.bidexCode!,
        brandName: String(a.brandName || "Clayton").trim().slice(0, 64),
        modelName: String(a.modelName || a.typeformLabel || "Zubehör").trim().slice(0, 128),
        priceGross: sell,
        listPriceGross: list,
      };
    });

  const withShipping = Boolean(inquiry.delivery?.withShipping);
  const shippingCost = withShipping ? round2(Math.min(200, Math.max(0, Number(inquiry.delivery?.shippingCostGross) || 0))) : 0;
  const externalOfferId =
    inquiry.jobrad?.externalOfferId && inquiry.jobrad.externalOfferId !== "n/a"
      ? inquiry.jobrad.externalOfferId
      : `cly-${inquiry.id}`;

  const payload: Record<string, any> = {
    ...(isUpdate ? {} : { externalOfferId }),
    customerName,
    customerEmail,
    customerType: inquiry.customerType || "EMPLOYEE",
    product,
    accessory,
    withShipping,
    ...(withShipping ? { shippingCostGross: shippingCost } : {}),
    deliveryDate: normalizeDeliveryDateIso(inquiry.deliveryDate),
    notes: inquiry.notes?.trim() ? inquiry.notes.trim().slice(0, 999) : null,
  };

  return payload;
}

const STATUS_LABELS_DE: Record<string, string> = {
  draft: "Angebot beim Kunden (noch änderbar)",
  order_journey_started: "Antrag vom Kunden gestartet",
  employer_decision_pending: "Wartet auf Arbeitgeber-Freigabe",
  jobrad_decision_pending: "Wartet auf JobRad-Prüfung",
  done: "Genehmigt & Auftrag erstellt",
  canceled: "Storniert",
};

export function mapJobradResponseToState(data: any, prev?: JobradOfferState): JobradOfferState {
  const code = String(data?.status?.current?.code ?? prev?.statusCode ?? "draft");
  const deTranslation =
    data?.status?.current?.translations?.de ||
    STATUS_LABELS_DE[code] ||
    data?.status?.current?.message ||
    code;

  const infos: string[] = Array.isArray(data?.status?.infos)
    ? data.status.infos.map((i: any) => String(i?.translations?.de || i?.message || i?.code || "")).filter(Boolean)
    : [];
  const errors: string[] = Array.isArray(data?.status?.errors)
    ? data.status.errors.map((e: any) => String(e?.translations?.de || e?.message || e?.code || "")).filter(Boolean)
    : [];

  const next: JobradOfferState = {
    ...(prev ?? {}),
    offerId: String(data?.id ?? prev?.offerId ?? ""),
    externalOfferId: String(data?.externalOfferId ?? prev?.externalOfferId ?? ""),
    offerNumber: String(data?.offerNumber ?? prev?.offerNumber ?? ""),
    offerCode: String(data?.offerCode ?? prev?.offerCode ?? ""),
    orderNumber: data?.orderNumber ?? prev?.orderNumber ?? null,
    statusCode: code,
    statusTextDe: String(deTranslation),
    portalOfferUrl: data?.links?.portalOffer ?? prev?.portalOfferUrl ?? null,
    portalOfferPdfUrl: data?.links?.portalOfferPdf ?? prev?.portalOfferPdfUrl ?? null,
    portalOrderUrl: data?.links?.portalOrder ?? prev?.portalOrderUrl ?? null,
    infos,
    errors,
    sentAt: prev?.sentAt ?? new Date().toISOString(),
    lastSyncedAt: new Date().toISOString(),
  };
  return next;
}

export async function checkJobradEligibility(
  email: string,
  selfEmployed = false,
  overrideCreds?: Partial<JobradCredentials>,
): Promise<JobradEligibilitySummary> {
  const cleanEmail = email.trim();
  if (!cleanEmail) throw new JobradApiError("Bitte zuerst eine Kunden-E-Mail angeben.", 400);

  const res = await jobradFetch(
    "/v2/employees/eligibility-checks/leasing",
    {
      method: "POST",
      body: { email: cleanEmail, selfEmployed },
    },
    overrideCreds,
  );

  const d = res?.data ?? {};
  const policies: any[] = Array.isArray(d.leasingPolicies) ? d.leasingPolicies : [];
  let minPriceGross: number | null = null;
  let maxPriceGross: number | null = null;
  let maxBikes: number | null = null;
  let preApprovalGranted: boolean | null = null;
  const policyLabels: string[] = [];

  for (const p of policies) {
    const type = String(p?.type ?? "");
    const label = String(p?.label ?? "").trim();
    const val = p?.value;
    if (/min.*price/i.test(type) && typeof val?.amount === "number") {
      minPriceGross = val.amount;
      policyLabels.push(`Mindestpreis: ${val.amount.toLocaleString("de-DE")} €`);
    } else if (/max.*price/i.test(type) && typeof val?.amount === "number") {
      maxPriceGross = val.amount;
      policyLabels.push(`Maximalpreis: ${val.amount.toLocaleString("de-DE")} €`);
    } else if (/max.*bike/i.test(type)) {
      if (typeof val?.amount === "number") {
        maxBikes = val.amount;
        policyLabels.push(`Max. Räder: ${val.amount}`);
      } else if (/unlimited/i.test(String(val?.label ?? ""))) {
        policyLabels.push("Max. Räder: Unbegrenzt");
      }
    } else if (/pre.*approval/i.test(type) && typeof val?.granted === "boolean") {
      preApprovalGranted = val.granted;
      if (val.granted) policyLabels.push("Arbeitgeber-Vorabfreigabe erteilt");
    } else if (/bike.*categor/i.test(type) && Array.isArray(val)) {
      const names = val.map((x: any) => x?.label).filter(Boolean);
      if (names.length > 0) policyLabels.push(`Erlaubt: ${names.join(", ")}`);
    } else if (Array.isArray(val)) {
      const names = val.map((x: any) => x?.label).filter(Boolean);
      if (names.length > 0 && label) policyLabels.push(`${label}: ${names.join(", ")}`);
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    registered: Boolean(d.employee?.registered),
    eligible: Boolean(d.eligibility?.eligible),
    selfEmployed: Boolean(d.employee?.selfEmployed),
    portalLink: d.employee?.portalLink ?? null,
    minPriceGross,
    maxPriceGross,
    maxBikes,
    preApprovalGranted,
    policyLabels,
  };
}

export async function createJobradOffer(
  inquiry: LeasingInquiry,
  overrideCreds?: Partial<JobradCredentials>,
): Promise<JobradOfferState> {
  const payload = buildJobradOfferPayload(inquiry, false);
  const res = await jobradFetch("/v2/offers", { method: "POST", body: payload }, overrideCreds);
  return mapJobradResponseToState(res?.data, inquiry.jobrad);
}

export async function updateJobradOffer(
  offerId: string,
  inquiry: LeasingInquiry,
  overrideCreds?: Partial<JobradCredentials>,
): Promise<JobradOfferState> {
  const payload = buildJobradOfferPayload(inquiry, true);
  const res = await jobradFetch(`/v2/offers/${encodeURIComponent(offerId)}`, { method: "PUT", body: payload }, overrideCreds);
  return mapJobradResponseToState(res?.data, inquiry.jobrad);
}

export async function getJobradOffer(
  offerId: string,
  prev?: JobradOfferState,
  overrideCreds?: Partial<JobradCredentials>,
): Promise<JobradOfferState> {
  const res = await jobradFetch(`/v2/offers/${encodeURIComponent(offerId)}`, { method: "GET" }, overrideCreds);
  return mapJobradResponseToState(res?.data, prev);
}

export async function listRecentJobradOffers(
  perPage = 50,
  overrideCreds?: Partial<JobradCredentials>,
): Promise<any[]> {
  const res = await jobradFetch(`/v2/offers?perPage=${perPage}`, { method: "GET" }, overrideCreds);
  return Array.isArray(res?.data) ? res.data : [];
}

export async function cancelJobradOffer(
  offerId: string,
  cancelReason:
    | "customer_wants_different_bicycle"
    | "not_deliverable"
    | "delivery_date_cannot_be_met"
    | "manufacturer_recall"
    | "other" = "other",
  prev?: JobradOfferState,
  overrideCreds?: Partial<JobradCredentials>,
): Promise<JobradOfferState> {
  const qs = new URLSearchParams({ cancelReason, contactFromEmployeeRequested: "false" });
  await jobradFetch(`/v2/offers/${encodeURIComponent(offerId)}?${qs.toString()}`, { method: "DELETE" }, overrideCreds);
  return {
    ...(prev ?? {}),
    offerId,
    statusCode: "canceled",
    statusTextDe: "Angebot wurde storniert.",
    lastSyncedAt: new Date().toISOString(),
  };
}
