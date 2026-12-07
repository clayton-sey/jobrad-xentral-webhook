/**
 * Liest Leasing-Vorgaenge aus dem sichtbaren Seitentext der Haendlerportale aus.
 *
 * - BusinessBike (dealer.businessbike.de): schneller deterministischer Parser
 *   (unbekanntes Zubehoer wird anschliessend optional per KI gemappt)
 * - Jobrad & alle anderen Leasingportale: KI-Auslesen + direktes Xentral-Artikel-Mapping
 *   in einem einzigen Gemini-Aufruf (GEMINI_API_KEY erforderlich)
 */

export interface LeasingAddress {
  name?: string;
  street: string;
  zipCode: string;
  city: string;
  country: string; // ISO-2, z.B. "DE"
}

export interface LeasingItem {
  kind: "bike" | "accessory" | "shipping";
  name: string;
  category?: string;
  gross: number;
  quantity: number;
  aiProductId?: string | null;
  aiCandidateIds?: string[];
  aiNote?: string;
}

export interface LeasingOrder {
  provider: string;          // = triggerTag in leasing-providers.json (oder leer bei unbekanntem Portal)
  detectedProvider?: string; // vom KI-Parser erkannter Portal-/Anbietername
  portalReference: string;   // Vorgangs-/Angebots-/Auftragsnummer -> Xentral customerOrderNumber
  bikeModel: string;
  frameSize?: string;
  wheelSize?: string;
  color?: string;
  modelYear?: string;
  customer: {
    salutation?: string;
    firstName: string;
    lastName: string;
    email: string;
    address: LeasingAddress | null;
  };
  items: LeasingItem[];
  totalGross: number | null;
  handoverDate?: string;
  lessor?: { raw: string; address: LeasingAddress | null };
}

export interface Portal {
  domain: string;
  provider: string;
  parser: "businessbike" | "ai";
}

export interface CatalogEntry {
  id: string;
  number: string;
  name: string;
}

export class ParseError extends Error {}

// ─── Hilfsfunktionen ────────────────────────────────────────────────

/** "2.676,00" -> 2676 ; liefert null wenn kein Betrag */
export function parseGermanAmount(s: string): number | null {
  const m = s.trim().match(/^(-?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})$/);
  if (!m) return null;
  return parseFloat(`${m[1]}${m[2]!.replace(/\./g, "")}.${m[3]}`);
}

const COUNTRY_CODES: Record<string, string> = {
  deutschland: "DE", germany: "DE",
  österreich: "AT", oesterreich: "AT", austria: "AT",
  schweiz: "CH", switzerland: "CH",
  niederlande: "NL", netherlands: "NL",
};

const LEGAL_FORM = /^(.*?\b(?:GmbH(?:\s*&\s*Co\.?\s*KG)?|mbH|AG|KG|SE|e\.\s?K\.|UG(?:\s*\(haftungsbeschränkt\))?|Ltd\.?|B\.?V\.?))\s+(.+)$/i;

/**
 * "Prinz-Albrecht-Str. 9 47058 Duisburg Deutschland" -> Adresse.
 * Mit withName=true wird ein Firmenname (bis zur Rechtsform) vorne abgetrennt.
 */
export function parseAddress(raw: string, withName = false): LeasingAddress | null {
  let s = raw.replace(/\s+/g, " ").trim();
  let country = "DE";
  // Schneide am ersten Vorkommen eines Landesnamens nach einer PLZ ab (verhindert Mitlesen folgender Seiten-Boxen wie "Verträge und Dokumente")
  const cmAfterZip = s.match(/^(.+?\b\d{4,5}\s+\S(?:.*?\S)?)\s+(Deutschland|Germany|Österreich|Oesterreich|Austria|Schweiz|Switzerland|Niederlande|Netherlands)\b.*$/i);
  if (cmAfterZip) {
    s = cmAfterZip[1]!.trim();
    country = COUNTRY_CODES[cmAfterZip[2]!.toLowerCase()] ?? "DE";
  } else {
    const cm = s.match(/\s(Deutschland|Germany|Österreich|Oesterreich|Austria|Schweiz|Switzerland|Niederlande|Netherlands)$/i);
    if (cm) {
      country = COUNTRY_CODES[cm[1]!.toLowerCase()] ?? "DE";
      s = s.slice(0, cm.index).trim();
    }
  }
  const m = s.match(/^(.*\S)\s+(\d{4,5})\s+(.+)$/);
  if (!m) return null;
  let street = m[1]!;
  const zipCode = m[2]!;
  const city = m[3]!.replace(/\s+-\s+.*$/, "").trim(); // "Hamburg - Hamburg" -> "Hamburg"

  let name: string | undefined;
  if (withName) {
    const nm = street.match(LEGAL_FORM);
    if (nm) {
      name = nm[1]!.trim();
      street = nm[2]!.trim();
    }
  }
  return { ...(name ? { name } : {}), street, zipCode, city, country };
}

function splitName(full: string) {
  const tokens = full.replace(/\s+/g, " ").trim().split(" ");
  let salutation: string | undefined;
  if (/^(frau|herr|divers)$/i.test(tokens[0] ?? "")) salutation = tokens.shift();
  const firstName = tokens.shift() ?? "";
  const lastName = tokens.join(" ") || "Unbekannt";
  return { ...(salutation ? { salutation } : {}), firstName, lastName };
}

// ─── BusinessBike ───────────────────────────────────────────────────

/** Feste Ueberschriften/Labels der BusinessBike-Detailseite (dealer.businessbike.de/bike-detail/...) */
const BB_LABELS = new Set([
  "Bike-Daten", "Typ", "Rahmennummer", "Rahmengröße", "Rahmenhöhe", "Größe", "Modelljahr", "Laufradgröße",
  "Farbe", "Rahmenmaterial", "Preise", "UVP (€)", "Bruttoverkaufspreis (€)", "Details des Nutzers",
  "E-Mail", "Adresse", "Aktionen", "Übergabe dokumentieren", "Verträge und Dokumente", "Leasingrechnung",
  "Service", "Serviceauswahl", "Servicezeitraum", "Leasing", "Übernahmedatum", "Leasingbeginn", "Leasingende",
  "Leasinggeber", "Versicherer",
]);

export function parseBusinessBike(text: string, provider: string): LeasingOrder {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  const valueLines = (label: string): string[] => {
    const i = lines.indexOf(label);
    if (i < 0) return [];
    const out: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (BB_LABELS.has(l) || l.startsWith("©")) break;
      out.push(l);
    }
    return out;
  };
  const single = (label: string) => valueLines(label)[0];
  const multi = (label: string) => valueLines(label).join(" ") || undefined;

  // Vorgangsnummer, z.B. C0337730001173237 ; Modell steht direkt darueber
  const refIdx = lines.findIndex(l => /^[A-Z]\d{10,}$/.test(l));
  if (refIdx < 1) throw new ParseError("Keine Vorgangsnummer gefunden – ist die Bike-Detailseite geöffnet?");
  const portalReference = lines[refIdx]!;
  const bikeModel = lines[refIdx - 1]!;

  // Kunde: Name steht direkt vor "E-Mail"
  const emailIdx = lines.indexOf("E-Mail");
  const email = single("E-Mail") ?? "";
  if (emailIdx < 1 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ParseError("Keine gültige Kunden-E-Mail gefunden.");
  }
  const name = splitName(lines[emailIdx - 1]!);
  const addressRaw = multi("Adresse");

  // Preise: Block zwischen "Bruttoverkaufspreis (€)" und "Details des Nutzers"
  // Aufbau: <Label> <UVP> <Brutto>  bzw. <Kategorie> ohne Betraege
  let start = lines.indexOf("Bruttoverkaufspreis (€)");
  if (start < 0) start = lines.indexOf("Preise");
  const end = lines.indexOf("Details des Nutzers", start + 1);
  if (start < 0 || end < 0) throw new ParseError("Preisblock nicht gefunden.");
  const priceLines = lines.slice(start + 1, end);

  const items: LeasingItem[] = [];
  let totalGross: number | null = null;
  let category: string | undefined;
  for (let i = 0; i < priceLines.length; i++) {
    const label = priceLines[i]!;
    if (parseGermanAmount(label) !== null) continue;
    const a = priceLines[i + 1] !== undefined ? parseGermanAmount(priceLines[i + 1]!) : null;
    if (a === null) { category = label; continue; } // Kategorie-Ueberschrift (Zubehör, Schlösser, ...)
    const b = priceLines[i + 2] !== undefined ? parseGermanAmount(priceLines[i + 2]!) : null;
    const gross = b ?? a; // zweite Spalte = Bruttoverkaufspreis
    i += b !== null ? 2 : 1;

    if (/^gesamtpreis$/i.test(label)) totalGross = gross;
    else if (/^bike$/i.test(label)) items.push({ kind: "bike", name: bikeModel, gross, quantity: 1 });
    else if (/versand/i.test(label)) items.push({ kind: "shipping", name: label, ...(category ? { category } : {}), gross, quantity: 1 });
    else items.push({ kind: "accessory", name: label, ...(category ? { category } : {}), gross, quantity: 1 });
  }
  if (!items.some(i => i.kind === "bike")) throw new ParseError("Kein Bike-Preis gefunden.");

  const lessorRaw = multi("Leasinggeber");
  const frameSize = single("Rahmengröße") ?? single("Rahmenhöhe") ?? single("Größe");
  const wheelSize = single("Laufradgröße");
  const color = single("Farbe");
  const modelYear = single("Modelljahr");
  const handoverDate = single("Übernahmedatum");

  return {
    provider,
    portalReference,
    bikeModel,
    ...(frameSize ? { frameSize } : {}),
    ...(wheelSize ? { wheelSize } : {}),
    ...(color ? { color } : {}),
    ...(modelYear ? { modelYear } : {}),
    customer: { ...name, email, address: addressRaw ? parseAddress(addressRaw) : null },
    items,
    totalGross,
    ...(handoverDate ? { handoverDate } : {}),
    ...(lessorRaw ? { lessor: { raw: lessorRaw, address: parseAddress(lessorRaw, true) } } : {}),
  };
}

// ─── KI-Parser + KI-Artikel-Mapping (Gemini) fuer Jobrad & alle Portale ───

const AI_SCHEMA = {
  type: "OBJECT",
  properties: {
    detectedProvider: { type: "STRING", nullable: true, description: "Erkannter Leasinganbieter (z.B. Jobrad, Bikeleasing.de, Business Bike, Deutsche Dienstrad, Mein-Dienstrad, Lease a Bike, Eurorad, Company Bike, KazenMaier, Eleasa, Linexo)" },
    portalReference: { type: "STRING", description: "Vorgangs-/Angebots-/Auftrags-/Bestellnummer des Portals (z.B. FHA-2600361, C033773..., BL-...)" },
    bikeModel: { type: "STRING" },
    frameSize: { type: "STRING", nullable: true, description: "Rahmengröße/Rahmenhöhe falls auf der Seite angegeben, z.B. M, L, Medium, Large, 50, 54, 55, 60" },
    wheelSize: { type: "STRING", nullable: true },
    color: { type: "STRING", nullable: true },
    modelYear: { type: "STRING", nullable: true },
    customerSalutation: { type: "STRING", nullable: true },
    customerFirstName: { type: "STRING" },
    customerLastName: { type: "STRING" },
    customerEmail: { type: "STRING" },
    customerStreet: { type: "STRING", nullable: true },
    customerZip: { type: "STRING", nullable: true },
    customerCity: { type: "STRING", nullable: true },
    customerCountry: { type: "STRING", nullable: true, description: "ISO-3166 Alpha-2, z.B. DE" },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", enum: ["bike", "accessory", "shipping"] },
          name: { type: "STRING" },
          category: { type: "STRING", nullable: true },
          gross: { type: "NUMBER", description: "Brutto-Verkaufspreis der Position in EUR (inkl. MwSt., NICHT UVP, ohne Abzug der Händler-Leasingprovision)" },
          quantity: { type: "INTEGER" },
          matchedProductId: { type: "STRING", nullable: true, description: "Exakte Xentral-Artikel-ID aus dem Katalog, oder null falls Variante/Größe/Farbe mehrdeutig" },
          candidateProductIds: { type: "ARRAY", items: { type: "STRING" }, description: "Bis zu 5 beste Xentral-Artikel-IDs aus dem Katalog als Vorschläge" },
          note: { type: "STRING", nullable: true, description: "Kurzer Hinweis falls matchedProductId=null (z.B. Rahmengröße fehlt im Portal)" },
        },
        required: ["kind", "name", "gross", "quantity", "candidateProductIds"],
      },
    },
    totalGross: { type: "NUMBER", nullable: true, description: "Gesamter Brutto-Verkaufspreis (Bike + Zubehör + Versand) laut Portal, falls ausgewiesen" },
    handoverDate: { type: "STRING", nullable: true },
    lessorName: { type: "STRING", nullable: true, description: "Leasinggeber / Rechnungsempfänger (z.B. JobRad GmbH, PEAC (Germany) GmbH, Grenke AG, MLF Mercator-Leasing, VPL Leasing GmbH)" },
    lessorStreet: { type: "STRING", nullable: true },
    lessorZip: { type: "STRING", nullable: true },
    lessorCity: { type: "STRING", nullable: true },
    lessorCountry: { type: "STRING", nullable: true },
  },
  required: ["portalReference", "bikeModel", "customerFirstName", "customerLastName", "customerEmail", "items"],
};

function buildAiPrompt(catalog: CatalogEntry[], pageText: string): string {
  const catalogText = catalog.map(p => `${p.id}\t${p.number}\t${p.name}`).join("\n");
  return `Du bekommst den sichtbaren Text einer Vorgangs-/Angebotsseite aus einem Dienstrad-Leasingportal (z.B. Jobrad, Bikeleasing.de, BusinessBike, Deutsche Dienstrad, Mein-Dienstrad, Lease a Bike, Eurorad, Company Bike etc.) sowie den aktuellen Xentral-Artikelkatalog von Clayton Bikes.

AUFGABE 1 – Auftragsdaten exakt aus dem Seitentext extrahieren:
- Erfinde nichts; fehlende Werte sind null.
- items: das Fahrrad (kind="bike"), jedes Zubehörteil einzeln (kind="accessory") und Versand/Fracht falls berechnet (kind="shipping", nur wenn > 0 EUR oder explizit als Versandposition aufgeführt).
- gross ist immer der vereinbarte Brutto-VERKAUFSpreis (inkl. 19% MwSt.) der Position in EUR als Zahl (NICHT die UVP, falls ein reduzierter Verkaufspreis daneben steht; und ziehe NICHT den Händler-Einkaufsrabatt der Leasingfirma ab).
- Leasinggeber / Rechnungsempfänger (falls auf der Seite genannt) in lessor*-Feldern.

AUFGABE 2 – Jede Position direkt dem Xentral-Artikelkatalog zuordnen (matchedProductId & candidateProductIds):
- Nutze ausschließlich IDs (erste Spalte) aus dem untenstehenden Katalog!
- kind="bike":
  * Ordne Modell (Active vs. Comfort) UND Rahmengröße zu: Active hat Medium (54) und Large (60); Comfort hat Medium (50) und Large (55).
  * WICHTIG: Steht KEINE Rahmengröße (weder M/L noch 50/54/55/60) auf der Seite, setze matchedProductId=null, packe die Größenvarianten des Modells in candidateProductIds und schreibe in note "Rahmengröße steht nicht im Portal – bitte Variante auswählen."
- kind="accessory":
  * Mappe Zubehör intelligent nach Bedeutung, Marke, Modell und Synonymen (z.B. "Stem Tracker" -> GPS-Tracker, "verstellbarer Vorbau" -> Lenkererhöhung, "Frontgepäckträger" -> Front Gepäckträger, "Gepäckträger hinten" -> Racktime Gepäckträger, "Iven 8210" -> Abus Kettenschloss Iven Chain usw.).
  * WICHTIG: Da das Zubehör zusammen mit einem E-Bike geleast wird, bevorzuge IMMER die Variante "- E-Bike Bundle" (SKU endet oft auf -B) gegenüber "- Einzelpreis", sofern beides im Katalog existiert!
  * Ist ein Zubehörteil z.B. wegen fehlender Farbangabe (Black vs. Mint / Brown vs. Black) nicht eindeutig, setze matchedProductId=null und gib die passenden Varianten in candidateProductIds zurück.
- kind="shipping":
  * Immer dem Artikel "Versand" (CLY10191) zuordnen.

XENTRAL-ARTIKELKATALOG (ID | SKU | Name):
${catalogText}

SEITENTEXT DES LEASINGPORTALS:
${pageText.slice(0, 35000)}`;
}

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

let lastHealthyModel: string | null = null;
let discoveredPool: { at: number; models: string[] } | null = null;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const TRANSIENT_STATUS = new Set([408, 429, 500, 502, 503, 504]);

async function getGeminiModelPool(apiKey: string): Promise<string[]> {
  const defaults = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3-flash", "gemini-3.5-pro"];
  if (discoveredPool && Date.now() - discoveredPool.at < 30 * 60 * 1000) {
    return orderPool(discoveredPool.models);
  }
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return orderPool(defaults);
    const data: any = await res.json();
    const all: string[] = (data?.models ?? [])
      .filter((m: any) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m: any) => String(m.name || "").replace(/^models\//, ""))
      .filter((n: string) => /^gemini-[0-9.]+-(flash|flash-lite|pro)$/i.test(n));

    if (all.length === 0) return orderPool(defaults);
    // Flash vor Flash-Lite vor Pro, innerhalb jeweils neueste Version zuerst
    const rank = (m: string) => (/-flash$/i.test(m) ? 0 : /-flash-lite$/i.test(m) ? 1 : 2);
    all.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
    discoveredPool = { at: Date.now(), models: all };
    return orderPool(all);
  } catch {
    return orderPool(defaults);
  }
}

function orderPool(pool: string[]): string[] {
  return Array.from(
    new Set([process.env.GEMINI_MODEL, lastHealthyModel, ...pool].filter((x): x is string => Boolean(x))),
  );
}

async function callOpenAiFallback(prompt: string): Promise<any | null> {
  const openAiKey = process.env.OPENAI_API_KEY;
  if (!openAiKey) return null;
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${openAiKey}` },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Antworte ausschließlich mit einem validen JSON-Objekt mit den Feldern: detectedProvider, portalReference, bikeModel, frameSize, wheelSize, color, modelYear, customerSalutation, customerFirstName, customerLastName, customerEmail, customerStreet, customerZip, customerCity, customerCountry, items (Array aus {kind, name, category, gross, quantity, matchedProductId, candidateProductIds, note}), totalGross, handoverDate, lessorName, lessorStreet, lessorZip, lessorCity, lessorCountry.",
        },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI-Fallback-Fehler ${res.status}: ${await res.text()}`);
  const json: any = await res.json();
  const raw = json?.choices?.[0]?.message?.content;
  return raw ? JSON.parse(raw) : null;
}

export async function callGeminiJson(prompt: string, schema: object): Promise<any> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const oa = await callOpenAiFallback(prompt);
    if (oa) return oa;
    throw new ParseError("GEMINI_API_KEY ist auf dem Server (Railway) noch nicht hinterlegt – wird für KI-Auslesen & KI-Zubehör-Mapping benötigt.");
  }

  const models = await getGeminiModelPool(apiKey);
  const dead404 = new Set<string>();
  let lastErr = "";

  // Bis zu 2 Durchlaeufe ueber verschiedene Gemini-Modell-Pools (umgeht 503 High-Demand-Spitzen einzelner Modelle sofort)
  for (let round = 0; round < 2; round++) {
    if (round > 0) await sleep(1000 + Math.floor(Math.random() * 500));
    for (const model of models) {
      if (dead404.has(model)) continue;
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0 },
          }),
        });
        if (res.ok) {
          lastHealthyModel = model;
          const json: any = await res.json();
          const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!raw) throw new ParseError("KI hat keine Daten geliefert.");
          return JSON.parse(raw);
        }
        const errBody = await res.text();
        lastErr = `Gemini (${model}) ${res.status}: ${errBody}`;
        if (res.status === 404) {
          dead404.add(model);
          if (lastHealthyModel === model) lastHealthyModel = null;
          continue;
        }
        if (TRANSIENT_STATUS.has(res.status)) {
          console.warn(`[gemini] ${model} returned ${res.status} (high demand / rate limit), failing over to next model...`);
          if (lastHealthyModel === model) lastHealthyModel = null;
          continue;
        }
        throw new Error(lastErr);
      } catch (err: any) {
        if (err instanceof ParseError) throw err;
        // Timeout / Netzwerkfehler -> naechstes Modell probieren
        if (err?.name === "TimeoutError" || err?.name === "AbortError" || err?.code === "ECONNRESET") {
          lastErr = `Gemini (${model}) Timeout`;
          console.warn(`[gemini] ${model} timed out, failing over to next model...`);
          continue;
        }
        throw err;
      }
    }
  }

  // Optionaler Zweitanbieter-Fallback (falls OPENAI_API_KEY in Railway gesetzt ist)
  const oa = await callOpenAiFallback(prompt);
  if (oa) return oa;

  throw new Error(
    "Alle Gemini-Modelle sind aktuell durch hohe Auslastung (503/429) überlastet. Bitte in wenigen Sekunden auf „Erneut versuchen“ klicken (Tipp: Pay-as-you-go / Billing in Google AI Studio aktivieren für garantierte Prioritäts-Kapazität).",
  );
}

export async function parseWithAI(text: string, provider: string, catalog: CatalogEntry[] = []): Promise<LeasingOrder> {
  const d: any = await callGeminiJson(buildAiPrompt(catalog, text), AI_SCHEMA);
  const validIds = new Set(catalog.map(c => c.id));

  const items: LeasingItem[] = (Array.isArray(d.items) ? d.items : [])
    .filter((i: any) => s(i?.name) && typeof i?.gross === "number")
    .map((i: any) => {
      const matched = s(i.matchedProductId);
      const candidates = Array.isArray(i.candidateProductIds)
        ? i.candidateProductIds.map((x: unknown) => String(x)).filter((id: string) => validIds.has(id))
        : [];
      return {
        kind: ["bike", "accessory", "shipping"].includes(i.kind) ? i.kind : "accessory",
        name: i.name.trim(),
        ...(s(i.category) ? { category: s(i.category)! } : {}),
        gross: i.gross,
        quantity: Number.isInteger(i.quantity) && i.quantity > 0 ? i.quantity : 1,
        aiProductId: matched && validIds.has(matched) ? matched : null,
        aiCandidateIds: candidates,
        ...(s(i.note) ? { aiNote: s(i.note)! } : {}),
      };
    });

  const portalReference = s(d.portalReference);
  const email = s(d.customerEmail) ?? "";
  if (!portalReference) throw new ParseError("KI hat keine Vorgangs-/Angebotsnummer auf der Seite gefunden.");
  if (!items.some(i => i.kind === "bike")) throw new ParseError("KI hat kein Fahrrad auf der Seite gefunden.");

  const addr = (street: unknown, zip: unknown, city: unknown, country: unknown, name?: unknown): LeasingAddress | null =>
    s(street) && s(zip) && s(city)
      ? { ...(s(name) ? { name: s(name)! } : {}), street: s(street)!, zipCode: s(zip)!, city: s(city)!, country: (s(country) ?? "DE").toUpperCase().slice(0, 2) }
      : null;

  const lessorAddress = addr(d.lessorStreet, d.lessorZip, d.lessorCity, d.lessorCountry, d.lessorName);
  const optional = {
    detectedProvider: s(d.detectedProvider),
    frameSize: s(d.frameSize),
    wheelSize: s(d.wheelSize),
    color: s(d.color),
    modelYear: s(d.modelYear),
    handoverDate: s(d.handoverDate),
  };

  return {
    provider,
    portalReference,
    bikeModel: s(d.bikeModel) ?? items.find(i => i.kind === "bike")!.name,
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v)),
    customer: {
      ...(s(d.customerSalutation) ? { salutation: s(d.customerSalutation)! } : {}),
      firstName: s(d.customerFirstName) ?? "",
      lastName: s(d.customerLastName) ?? "Unbekannt",
      email,
      address: addr(d.customerStreet, d.customerZip, d.customerCity, d.customerCountry),
    },
    items,
    totalGross: typeof d.totalGross === "number" ? d.totalGross : null,
    ...(s(d.lessorName) ? { lessor: { raw: [d.lessorName, d.lessorStreet, d.lessorZip, d.lessorCity].filter(Boolean).join(" "), address: lessorAddress } } : {}),
  };
}
