/**
 * Katalog & Bidex-Mapping fuer die Erstellung von Leasingangeboten (JobRad Connect API v2 + alle weiteren Portale).
 * Abgeleitet aus den echten Clayton-Xentral-Artikeln und 50 verifizierten Live-JobRad-Angeboten.
 */

export interface OfferBikePreset {
  sku: string;
  modelKey: "active" | "comfort";
  sizeKey: "M" | "L";
  brandName: string;
  modelName: string;
  size: string;          // z.B. "Medium (54)"
  sizeCm: string;        // z.B. "54"
  modelYear: string;
  bidexCode: string;     // "123010" (Pedelec / City-Urban E-Bike)
  categoryLabel: string; // fuer Nicht-API-Portale
  driveManufacturer: string;
  batteryCapacity: string; // Wh ohne Einheit fuer JobRad ("360")
  wheelSize: string;
  color: string;
  priceGross: number;
  listPriceGross: number;
}

export interface OfferAccessoryPreset {
  sku: string;
  typeformLabels: string[];
  brandName: string;
  modelName: string;
  categoryLabel: string;
  bidexCode: string | null; // null = bei JobRad nicht leasingfaehig (z.B. Koerbe)
  jobradLeasable: boolean;
  priceGross: number;
  listPriceGross: number;
}

export const JOBRAD_BASKET_NOTE =
  "Körbe sind bei Jobrad nicht leasingfähig und würden bei Annahme des Angebots separat abgerechnet werden.\n\nLG Team Clayton";

export const OFFER_BIKES: OfferBikePreset[] = [
  {
    sku: "CLYO2ACTM54",
    modelKey: "active",
    sizeKey: "M",
    brandName: "Clayton",
    modelName: "Clayton O2 - Active",
    size: "Medium (54)",
    sizeCm: "54",
    modelYear: "2026",
    bidexCode: "123010",
    categoryLabel: "E-Bike / Pedelec bis 25 km/h (City / Urban)",
    driveManufacturer: "Bafang",
    batteryCapacity: "360",
    wheelSize: '28"',
    color: "",
    priceGross: 2499,
    listPriceGross: 2499,
  },
  {
    sku: "CLYO2ACTL60",
    modelKey: "active",
    sizeKey: "L",
    brandName: "Clayton",
    modelName: "Clayton O2 - Active",
    size: "Large (60)",
    sizeCm: "60",
    modelYear: "2026",
    bidexCode: "123010",
    categoryLabel: "E-Bike / Pedelec bis 25 km/h (City / Urban)",
    driveManufacturer: "Bafang",
    batteryCapacity: "360",
    wheelSize: '28"',
    color: "",
    priceGross: 2499,
    listPriceGross: 2499,
  },
  {
    sku: "CLYCOM50",
    modelKey: "comfort",
    sizeKey: "M",
    brandName: "Clayton",
    modelName: "Clayton O2 - Comfort",
    size: "Medium (50)",
    sizeCm: "50",
    modelYear: "2026",
    bidexCode: "123010",
    categoryLabel: "E-Bike / Pedelec bis 25 km/h (City / Urban)",
    driveManufacturer: "Bafang",
    batteryCapacity: "360",
    wheelSize: '28"',
    color: "",
    priceGross: 2499,
    listPriceGross: 2499,
  },
  {
    sku: "CLYCOM55",
    modelKey: "comfort",
    sizeKey: "L",
    brandName: "Clayton",
    modelName: "Clayton O2 - Comfort",
    size: "Large (55)",
    sizeCm: "55",
    modelYear: "2026",
    bidexCode: "123010",
    categoryLabel: "E-Bike / Pedelec bis 25 km/h (City / Urban)",
    driveManufacturer: "Bafang",
    batteryCapacity: "360",
    wheelSize: '28"',
    color: "",
    priceGross: 2499,
    listPriceGross: 2499,
  },
];

export const OFFER_ACCESSORIES: OfferAccessoryPreset[] = [
  {
    sku: "CLYRCKTG",
    typeformLabels: ["Racktime Gepäckträger", "Gepäckträger hinten"],
    brandName: "Racktime",
    modelName: "Gepäckträger hinten",
    categoryLabel: "Gepäckträger",
    bidexCode: "208050",
    jobradLeasable: true,
    priceGross: 69,
    listPriceGross: 69,
  },
  {
    sku: "CLYFG",
    typeformLabels: ["Front Gepäckträger", "Frontgepäckträger"],
    brandName: "Clayton",
    modelName: "Front Gepäckträger",
    categoryLabel: "Gepäckträger",
    bidexCode: "208050",
    jobradLeasable: true,
    priceGross: 39,
    listPriceGross: 39,
  },
  {
    sku: "CLYKV",
    typeformLabels: ["Korb vorne", "Korb Vorderrad"],
    brandName: "Clayton",
    modelName: "Korb Vorderrad",
    categoryLabel: "Korb",
    bidexCode: null,
    jobradLeasable: false,
    priceGross: 35,
    listPriceGross: 35,
  },
  {
    sku: "RCKTB",
    typeformLabels: ["Racktime Korb", "Racktime BASKIT", "Korb Hinterrad"],
    brandName: "Racktime",
    modelName: "Racktime BASKIT",
    categoryLabel: "Korb",
    bidexCode: null,
    jobradLeasable: false,
    priceGross: 69,
    listPriceGross: 69,
  },
  {
    sku: "CLYGPS",
    typeformLabels: ["GPS Tracker", "GPS-Tracker", "Stem Tracker"],
    brandName: "Clayton",
    modelName: "Stem Tracker (fest verbaut)",
    categoryLabel: "GPS Diebstahlschutz",
    bidexCode: "301370",
    jobradLeasable: true,
    priceGross: 39,
    listPriceGross: 39,
  },
  {
    sku: "ERGTOCT",
    typeformLabels: ["Verstellbarer Vorbau", "Lenkererhöhung"],
    brandName: "Clayton",
    modelName: "Verstellbarer Vorbau",
    categoryLabel: "Vorbau",
    bidexCode: "205020",
    jobradLeasable: true,
    priceGross: 35,
    listPriceGross: 35,
  },
  {
    sku: "LTSCL-B",
    typeformLabels: ["Comfort Lenker", "Comfort Lenker | LightSkin"],
    brandName: "LightSkin",
    modelName: "Comfort Lenker",
    categoryLabel: "Lenker",
    bidexCode: "205010",
    jobradLeasable: true,
    priceGross: 59,
    listPriceGross: 59,
  },
  {
    sku: "CLY10224",
    typeformLabels: ["Texlock orbit", "Texlock Orbit"],
    brandName: "Texlock",
    modelName: "Orbit",
    categoryLabel: "Kettenschloss",
    bidexCode: "301550",
    jobradLeasable: true,
    priceGross: 149,
    listPriceGross: 149,
  },
  {
    sku: "CLY10228",
    typeformLabels: ["ABUS Rahmenschloss + Kette", "ABUS Rahmenschloss + Einsteckkette"],
    brandName: "Abus",
    modelName: "Granit XPlus 6950AM + Einsteckkette",
    categoryLabel: "Rahmenschloss & Einsteckkette",
    bidexCode: "301542",
    jobradLeasable: true,
    priceGross: 99,
    listPriceGross: 99,
  },
  {
    sku: "ABUSGB",
    typeformLabels: ["ABUS Goose 6206k", "ABUS Goose 6206K", "ABUS Goose 6208K"],
    brandName: "Abus",
    modelName: "Goose 6206K",
    categoryLabel: "Kettenschloss",
    bidexCode: "301550",
    jobradLeasable: true,
    priceGross: 79,
    listPriceGross: 79,
  },
  {
    sku: "CLYLEG-B",
    typeformLabels: ["Leder Ergo Griffe", "Clayton Leder Ergo"],
    brandName: "Clayton",
    modelName: "Leder Ergogriffe",
    categoryLabel: "Griffe",
    bidexCode: "205030",
    jobradLeasable: true,
    priceGross: 29,
    listPriceGross: 29,
  },
  {
    sku: "BRKB67-B",
    typeformLabels: ["Brooks B67"],
    brandName: "Brooks",
    modelName: "B67",
    categoryLabel: "Sattel",
    bidexCode: "206010",
    jobradLeasable: true,
    priceGross: 119,
    listPriceGross: 119,
  },
  {
    sku: "CLYAK",
    typeformLabels: ["Clayton O2 Akku", "Zweitakku"],
    brandName: "Bafang",
    modelName: "Chameleon 36V 9.6Ah",
    categoryLabel: "Zweitakku",
    bidexCode: "202222",
    jobradLeasable: true,
    priceGross: 279,
    listPriceGross: 279,
  },
  {
    sku: "ABUIC",
    typeformLabels: ["Abus Iven Chain 8210", "Abus Kettenschloss Iven Chain"],
    brandName: "Abus",
    modelName: "Iven Chain 8210",
    categoryLabel: "Kettenschloss",
    bidexCode: "301550",
    jobradLeasable: true,
    priceGross: 75,
    listPriceGross: 75,
  },
  {
    sku: "BRKB17-B",
    typeformLabels: ["Brooks B17"],
    brandName: "Brooks",
    modelName: "B17",
    categoryLabel: "Sattel",
    bidexCode: "206010",
    jobradLeasable: true,
    priceGross: 109,
    listPriceGross: 109,
  },
  {
    sku: "BRKC19-B",
    typeformLabels: ["Brooks C19", "Brooks C19 Cambium"],
    brandName: "Brooks",
    modelName: "C19 Cambium",
    categoryLabel: "Sattel",
    bidexCode: "206010",
    jobradLeasable: true,
    priceGross: 89,
    listPriceGross: 89,
  },
];

export interface PortalDirectoryEntry {
  provider: string;
  dealerUrl: string;
  specialFieldLabel?: string;
}

export const PORTAL_DIRECTORY: PortalDirectoryEntry[] = [
  { provider: "Jobrad", dealerUrl: "https://fachhandel.jobrad.org" },
  { provider: "Business Bike", dealerUrl: "https://dealer.businessbike.de", specialFieldLabel: "Quickstart / Arbeitgeber-ID" },
  { provider: "Deutsche Dienstrad", dealerUrl: "https://portal.deutsche-dienstrad.de" },
  { provider: "Lease a Bike", dealerUrl: "https://portal.lease-a-bike.de", specialFieldLabel: "Bestellcode" },
  { provider: "Bikeleasing.de", dealerUrl: "https://portal.bikeleasing.de", specialFieldLabel: "Nutzer-ID" },
  { provider: "Company Bike", dealerUrl: "https://portal.company-bike.com", specialFieldLabel: "QR-Code" },
  { provider: "JOOLL", dealerUrl: "https://partner.jooll.de" },
  { provider: "Eurorad", dealerUrl: "https://fachhandel.eurorad.de", specialFieldLabel: "Eurorad-Token" },
  { provider: "Mein-Dienstrad", dealerUrl: "https://portal.mein-dienstrad.de" },
  { provider: "Beovelo", dealerUrl: "https://portal.beovelo.de" },
  { provider: "Kazenmaier", dealerUrl: "https://portal.kazenmaier.de" },
  { provider: "Rad im Dienst", dealerUrl: "https://portal.radimdienst.de" },
  { provider: "Dein-Jobbike", dealerUrl: "https://portal.dein-jobbike.de" },
  { provider: "Primandis", dealerUrl: "https://portal.primandis.de" },
  { provider: "Eleasa", dealerUrl: "https://portal.eleasa.de" },
  { provider: "AMS", dealerUrl: "https://www.ams-dienstrad.de" },
];

const normKey = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

export function isJobradProvider(provider: string | undefined): boolean {
  return normKey(provider ?? "") === "jobrad";
}

export function findPortalDirectoryEntry(provider: string | undefined): PortalDirectoryEntry | null {
  const k = normKey(provider ?? "");
  if (!k) return null;
  return (
    PORTAL_DIRECTORY.find(p => normKey(p.provider) === k) ??
    PORTAL_DIRECTORY.find(p => {
      const pk = normKey(p.provider);
      return pk.length >= 4 && (k.includes(pk) || pk.includes(k));
    }) ??
    null
  );
}

export function resolveBikePreset(modelLabel: string | undefined, sizeLabel: string | undefined): OfferBikePreset {
  const m = (modelLabel ?? "").toLowerCase();
  const s = (sizeLabel ?? "").toLowerCase();
  const modelKey: "active" | "comfort" = m.includes("comfort") ? "comfort" : "active";
  const isLarge = /\blarge\b|\b60\b|\b55\b|^l$/i.test(s);
  const sizeKey: "M" | "L" = isLarge ? "L" : "M";
  return (
    OFFER_BIKES.find(b => b.modelKey === modelKey && b.sizeKey === sizeKey) ??
    OFFER_BIKES[0]!
  );
}

export function resolveAccessoryPreset(label: string, catalogList: OfferAccessoryPreset[] = OFFER_ACCESSORIES): OfferAccessoryPreset | null {
  const target = normKey(label);
  if (!target) return null;
  for (const preset of catalogList) {
    if (normKey(preset.sku) === target || normKey(preset.modelName) === target) return preset;
    if (preset.typeformLabels.some(l => normKey(l) === target)) return preset;
  }
  for (const preset of catalogList) {
    if (preset.typeformLabels.some(l => target.includes(normKey(l)) || normKey(l).includes(target))) return preset;
  }
  return null;
}

// ─── Live-Abgleich mit der Xentral-Artikelschnittstelle (Preise & neue Zubehoer-Artikel, 10 Min. Cache) ───

import { SkuMapper } from "./sku-mapper";

let liveXentralCache: {
  at: number;
  bikes: OfferBikePreset[];
  accessories: OfferAccessoryPreset[];
} | null = null;

function inferBidexFromName(name: string): { bidexCode: string | null; categoryLabel: string; jobradLeasable: boolean } {
  const n = name.toLowerCase();
  if (/korb|baskit/.test(n)) return { bidexCode: null, categoryLabel: "Korb", jobradLeasable: false };
  if (/rahmenschloss.*kette|6950.*kette/.test(n)) return { bidexCode: "301542", categoryLabel: "Rahmenschloss & Einsteckkette", jobradLeasable: true };
  if (/rahmenschloss|6950/.test(n)) return { bidexCode: "301540", categoryLabel: "Rahmenschloss", jobradLeasable: true };
  if (/einsteckkette/.test(n)) return { bidexCode: "301541", categoryLabel: "Einsteckkette", jobradLeasable: true };
  if (/schloss|goose|yarnit|iven|orbit|texlock/.test(n)) return { bidexCode: "301550", categoryLabel: "Schloss", jobradLeasable: true };
  if (/gepäckträger|gepaecktraeger/.test(n)) return { bidexCode: "208050", categoryLabel: "Gepäckträger", jobradLeasable: true };
  if (/gps|tracker/.test(n)) return { bidexCode: "301370", categoryLabel: "GPS Diebstahlschutz", jobradLeasable: true };
  if (/sattel|brooks\s+[bc]\d+|essenza/.test(n)) return { bidexCode: "206010", categoryLabel: "Sattel", jobradLeasable: true };
  if (/griff|ergo|slender/.test(n)) return { bidexCode: "205030", categoryLabel: "Griffe", jobradLeasable: true };
  if (/lenkererhöhung|vorbau/.test(n)) return { bidexCode: "205020", categoryLabel: "Vorbau", jobradLeasable: true };
  if (/lenker/.test(n)) return { bidexCode: "205010", categoryLabel: "Lenker", jobradLeasable: true };
  if (/akku/.test(n)) return { bidexCode: "202222", categoryLabel: "Zweitakku", jobradLeasable: true };
  if (/rücklicht|scheinwerfer|licht/.test(n)) return { bidexCode: "207070", categoryLabel: "Beleuchtung", jobradLeasable: true };
  if (/spc\+|phone|handlebar mount/.test(n)) return { bidexCode: "301391", categoryLabel: "Halterung", jobradLeasable: true };
  return { bidexCode: "208050", categoryLabel: "Zubehör", jobradLeasable: true };
}

export async function getLiveOfferCatalog(): Promise<{ bikes: OfferBikePreset[]; accessories: OfferAccessoryPreset[] }> {
  if (liveXentralCache && Date.now() - liveXentralCache.at < 10 * 60 * 1000) {
    return { bikes: liveXentralCache.bikes, accessories: liveXentralCache.accessories };
  }
  const url = process.env.XENTRAL_API_URL;
  const token = process.env.XENTRAL_API_TOKEN;
  if (!url || !token) {
    return { bikes: OFFER_BIKES, accessories: OFFER_ACCESSORIES };
  }

  try {
    const raw = await new SkuMapper(url, token).getXentralProducts();
    const bySku = new Map<string, any>();
    for (const p of raw) {
      const sku = String(p?.number ?? "").trim();
      if (sku && !/container$/i.test(sku)) bySku.set(sku, p);
    }

    const bikes = OFFER_BIKES.map((b) => {
      const xp = bySku.get(b.sku);
      const gross = Number(xp?.salesPriceGross?.amount);
      if (Number.isFinite(gross) && gross > 0) {
        return { ...b, priceGross: Math.round(gross * 100) / 100, listPriceGross: Math.max(b.listPriceGross, Math.round(gross * 100) / 100) };
      }
      return b;
    });

    const knownSkus = new Set(OFFER_ACCESSORIES.map((a) => a.sku));
    const accessories: OfferAccessoryPreset[] = OFFER_ACCESSORIES.map((a) => {
      const xp = bySku.get(a.sku);
      const gross = Number(xp?.salesPriceGross?.amount);
      if (Number.isFinite(gross) && gross > 0) {
        const rounded = Math.round(gross * 100) / 100;
        return { ...a, priceGross: rounded, listPriceGross: Math.max(rounded, a.listPriceGross) };
      }
      return a;
    });

    // Weitere aktive Zubehoer-Artikel aus Xentral ergaenzen (ohne Einzelpreis-Dubletten, Versand, Rabatt, Service)
    const skipSkus = new Set(["1000005", "CLY10191", "CLY10192", "CLYIW", "1012", "1013", "1014", "1015", "1017", "1018", "CLY10221", "CLY10222", ...bikes.map(b => b.sku)]);
    for (const p of raw) {
      const sku = String(p?.number ?? "").trim();
      const name = String(p?.name ?? "").trim();
      if (!sku || !name || knownSkus.has(sku) || skipSkus.has(sku) || /container$/i.test(sku)) continue;
      if (/- Einzelpreis$/i.test(name) && bySku.has(sku.replace(/-S$/i, "-B"))) continue;
      const gross = Number(p?.salesPriceGross?.amount);
      if (!Number.isFinite(gross) || gross <= 0) continue;

      const cleanName = name.replace(/\s*-\s*(E-Bike Bundle|Einzelpreis|Standard)$/i, "").trim();
      const inferred = inferBidexFromName(cleanName);
      const brand =
        /brooks/i.test(cleanName) ? "Brooks" :
        /abus/i.test(cleanName) ? "Abus" :
        /texlock/i.test(cleanName) ? "Texlock" :
        /racktime/i.test(cleanName) ? "Racktime" :
        /lightskin/i.test(cleanName) ? "LightSkin" :
        /selle royal/i.test(cleanName) ? "Selle Royal" :
        /spc\+/i.test(cleanName) ? "SP Connect" :
        String(p?.manufacturerName || "Clayton").replace(/\s+Bikes$/i, "").trim() || "Clayton";

      accessories.push({
        sku,
        typeformLabels: [cleanName, name],
        brandName: brand,
        modelName: cleanName.replace(new RegExp(`^${brand}\\s+`, "i"), "").trim() || cleanName,
        categoryLabel: inferred.categoryLabel,
        bidexCode: inferred.bidexCode,
        jobradLeasable: inferred.jobradLeasable,
        priceGross: Math.round(gross * 100) / 100,
        listPriceGross: Math.round(gross * 100) / 100,
      });
    }

    liveXentralCache = { at: Date.now(), bikes, accessories };
    return { bikes, accessories };
  } catch (err) {
    console.warn("[offers] Konnte Live-Xentral-Preise nicht laden, nutze Katalog-Fallback:", err);
    return { bikes: OFFER_BIKES, accessories: OFFER_ACCESSORIES };
  }
}
