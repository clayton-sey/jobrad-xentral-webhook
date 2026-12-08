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
    color: "Silber",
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
    color: "Silber",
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
    color: "Silber",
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
    color: "Silber",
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

export function resolveAccessoryPreset(label: string): OfferAccessoryPreset | null {
  const target = normKey(label);
  if (!target) return null;
  for (const preset of OFFER_ACCESSORIES) {
    if (normKey(preset.sku) === target || normKey(preset.modelName) === target) return preset;
    if (preset.typeformLabels.some(l => normKey(l) === target)) return preset;
  }
  for (const preset of OFFER_ACCESSORIES) {
    if (preset.typeformLabels.some(l => target.includes(normKey(l)) || normKey(l).includes(target))) return preset;
  }
  return null;
}
