/**
 * Offline-Test fuer den Leasing-Intake (kein echter Xentral-Zugriff).
 *   npx tsx test-leasing-intake.ts
 */
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import http from "http";
import express from "express";
import { parseBusinessBike, parseAddress, parseGermanAmount } from "./leasing-parsers";
import { mapOrder, checkOrder, round2 } from "./leasing-mapper";

const text = fs.readFileSync(path.join(__dirname, "fixtures/businessbike-detail.txt"), "utf8");
const products = JSON.parse(fs.readFileSync(path.join(__dirname, "products.json"), "utf8"))
  .filter((p: any) => p.category !== "C-Parts" && !/container$/i.test(p.number))
  .map((p: any, i: number) => ({ id: String(1000 + i), number: p.number, name: p.name }));

// ─── Parser ──────────────────────────────────────────────────────────
assert.equal(parseGermanAmount("2.676,00"), 2676);
assert.equal(parseGermanAmount("39,00"), 39);
assert.equal(parseGermanAmount("Bike"), null);

const order = parseBusinessBike(text, "Business Bike");
assert.equal(order.portalReference, "C0000000000000001");
assert.equal(order.bikeModel, "Clayton Bikes Clayton O2 - Active");
assert.equal(order.color, "schwarz");
assert.equal(order.wheelSize, '28"');
assert.equal(order.frameSize, undefined);
assert.equal(order.handoverDate, "04.12.2026");
assert.deepEqual(order.customer, {
  salutation: "Frau", firstName: "Erika", lastName: "Musterfrau", email: "erika.musterfrau@example.com",
  address: { street: "Musterstraße 12", zipCode: "47058", city: "Duisburg", country: "DE" },
});
assert.equal(order.totalGross, 2676);
assert.deepEqual(order.items.map(i => [i.kind, i.name, i.category ?? null, i.gross]), [
  ["bike", "Clayton Bikes Clayton O2 - Active", null, 2499],
  ["accessory", "Frontgepäckträger", "Zubehör", 39],
  ["shipping", "Versand", "Zubehör", 59],
  ["accessory", "Abus Goose 6206K", "Schlösser", 79],
]);
assert.deepEqual(order.lessor?.address, { name: "PEAC (Germany) GmbH", street: "Gertrudenstraße 2", zipCode: "20095", city: "Hamburg", country: "DE" });
assert.deepEqual(parseAddress("Bikeleasing-Service GmbH & Co. KG Ernst-August-Straße 1-2 37170 Uslar", true),
  { name: "Bikeleasing-Service GmbH & Co. KG", street: "Ernst-August-Straße 1-2", zipCode: "37170", city: "Uslar", country: "DE" });
assert.deepEqual(parseAddress("Alte Herrenhäuser Straße 19 30419 Hannover Deutschland Verträge und Dokumente Leasingrechnung"),
  { street: "Alte Herrenhäuser Straße 19", zipCode: "30419", city: "Hannover", country: "DE" });
assert.throws(() => parseBusinessBike("Dashboard\nirgendwas", "Business Bike"), /Vorgangsnummer/);

// ─── Mapping ─────────────────────────────────────────────────────────
const lines = mapOrder(order, products);
const byLabel = (l: string) => lines.find(x => x.label === l)!;
const nameOf = (id: string | null) => products.find((p: any) => p.id === id)?.name ?? null;

const bike = byLabel("Clayton Bikes Clayton O2 - Active");
assert.equal(bike.productId, null, "ohne Rahmengroesse keine automatische Variante");
assert.deepEqual(bike.candidates.map(c => c.name).sort(), ["Clayton O2 - Active - Large (60)", "Clayton O2 - Active - Medium (54)"]);
assert.match(bike.note!, /Rahmengröße/);

assert.equal(mapOrder({ ...order, frameSize: "M" }, products)[0]!.productId && nameOf(mapOrder({ ...order, frameSize: "M" }, products)[0]!.productId), "Clayton O2 - Active - Medium (54)");
assert.equal(nameOf(mapOrder({ ...order, frameSize: "60" }, products)[0]!.productId), "Clayton O2 - Active - Large (60)");
assert.equal(nameOf(mapOrder({ ...order, bikeModel: "Clayton Bikes Clayton O2 - Active (60)" }, products)[0]!.productId), "Clayton O2 - Active - Large (60)");

assert.equal(nameOf(byLabel("Frontgepäckträger").productId), "Front Gepäckträger");
assert.equal(nameOf(byLabel("Versand").productId), "Versand");
const lock = byLabel("Abus Goose 6206K");
assert.equal(lock.productId, null, "6206K existiert nicht in Xentral -> manuell");
assert.ok(lock.candidates.some(c => c.name.startsWith("Abus Goose 6208K")));

const warnings = checkOrder(order, { name: "PEAC (Germany) GmbH", zipCode: "20022" });
assert.equal(warnings.length, 1);
assert.match(warnings[0]!, /Leasinggeber im Portal/);

console.log("Parser + Mapping OK");
for (const l of lines) console.log(`  ${l.label.padEnd(36)} ${String(l.gross).padStart(7)} €  -> ${nameOf(l.productId) ?? "(auswählen: " + l.candidates.map(c => c.name).join(" | ") + ")"}`);

// ─── Endpunkte mit gemocktem Xentral ─────────────────────────────────
async function endpoints() {
  process.env.XENTRAL_API_URL = "https://xentral.test";
  process.env.XENTRAL_API_TOKEN = "t";
  process.env.LEASING_INTAKE_API_KEY = "secret";

  const posted: any[] = [];
  const masterAddresses: any[] = [];
  let geminiCalls = 0;
  const activeLargeId = products.find((p: any) => p.name === "Clayton O2 - Active - Large (60)")!.id;
  const brooksBundleId = products.find((p: any) => p.name === "Brooks B67, Brown - E-Bike Bundle")!.id;
  const gpsId = products.find((p: any) => p.name === "GPS-Tracker")!.id;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.includes("generativelanguage.googleapis.com")) {
      if (url.endsWith("/v1beta/models")) {
        return new Response(
          JSON.stringify({
            models: [
              { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-3.5-flash", supportedGenerationMethods: ["generateContent"] },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      geminiCalls++;
      // Erster Aufruf simuliert 503 High Demand -> muss automatisch auf naechstes Modell wechseln!
      if (geminiCalls === 1) {
        return new Response(JSON.stringify({ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      const aiPayload = {
        detectedProvider: "Jobrad",
        portalReference: "FHA-9999999",
        bikeModel: "Clayton O2 - Active",
        frameSize: "Large (60)",
        customerFirstName: "Max",
        customerLastName: "Mustermann",
        customerEmail: "max@example.com",
        customerStreet: "Hauptstr. 1",
        customerZip: "20095",
        customerCity: "Hamburg",
        customerCountry: "DE",
        totalGross: 2638,
        items: [
          { kind: "bike", name: "Clayton O2 - Active 60cm", gross: 2499, quantity: 1, matchedProductId: activeLargeId, candidateProductIds: [activeLargeId] },
          { kind: "accessory", name: "Brooks Sattel B67 braun", gross: 90, quantity: 1, matchedProductId: brooksBundleId, candidateProductIds: [brooksBundleId] },
          { kind: "accessory", name: "Stem Tracker verbaut", gross: 49, quantity: 1, matchedProductId: gpsId, candidateProductIds: [gpsId] },
        ],
      };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(aiPayload) }] } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (!url.startsWith("https://xentral.test")) return realFetch(input, init);
    const json = (body: any, status = 200, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (url.includes("/api/v1/products")) {
      const page = Number(new URL(url).searchParams.get("page[number]"));
      return json({ data: page === 1 ? products : [] });
    }
    if (url.includes("/api/v1/projects")) {
      return json({
        data: [
          { id: "5", name: "Kauf Kunde", keyName: "CLAYTONSHOP" },
          { id: "6", name: "Leasing Abholung", keyName: "LEASING-ABHOLUNG" },
          { id: "7", name: "Leasing Versand", keyName: "LEASING-VERSAND" },
        ],
      });
    }
    if (url.includes("/api/v1/salesOrders?")) {
      const num = new URL(url).searchParams.get("filter[0][value]");
      return json({ data: posted.some(p => p.customerOrderNumber === num) ? [{}] : [] });
    }
    if (url.includes("/api/v2/customers?")) return json({ data: [] });
    if (url.endsWith("/api/v2/customers") && init?.method === "POST") return json({}, 201, { location: "/api/v2/customers/777" });
    if (url.includes("/api/v2/customers/") && url.endsWith("/addresses") && init?.method === "POST") {
      masterAddresses.push(JSON.parse(init.body));
      return json({ data: { id: "masterdata" } }, 201);
    }
    if (url.endsWith("/api/v3/salesOrders") && init?.method === "POST") { posted.push(JSON.parse(init.body)); return json({ data: { id: "4242" } }); }
    return json({ error: "unexpected " + url }, 500);
  }) as typeof fetch;

  const { leasingRouter } = await import("./leasing-intake");
  const app = express();
  app.use(express.json());
  app.use("/leasing", leasingRouter);
  const server = http.createServer(app).listen(0);
  const port = (server.address() as any).port;
  const call = (p: string, body: any, key = "secret") =>
    realFetch(`http://127.0.0.1:${port}${p}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });

  const url = "https://dealer.businessbike.de/bike-detail/1551677598";
  try {
    assert.equal((await call("/leasing/extract", { url, text }, "wrong")).status, 401);
    assert.equal((await call("/leasing/extract", { url: "chrome://extensions", text })).status, 400);

    const ex: any = await (await call("/leasing/extract", { url, text })).json();
    assert.equal(ex.existing, false);
    assert.equal(ex.provider.discountPercent, 6);
    assert.equal(ex.suggestedProjectId, "7"); // Versandposition vorhanden -> Leasing Versand vorgeschlagen
    assert.ok(ex.providers.some((p: any) => p.name === "Jobrad" && p.discountPercent === 7));

    const chosen = ex.lines.map((l: any) => ({
      ...l,
      productId: l.productId ?? l.candidates[0].id, // im Popup ausgewaehlt
    }));
    // Ohne projectId -> 400
    assert.equal((await call("/leasing/create", { url, order: ex.order, lines: chosen })).status, 400);

    // Explizit "Leasing Abholung" (ID 6) gewaehlt -> setzt Projekt 6 und KEINEN "Abholung Hamburg" Tag
    const cr = await call("/leasing/create", { url, order: ex.order, lines: chosen, projectId: "6" });
    const crJson: any = await cr.json();
    assert.equal(cr.status, 200, JSON.stringify(crJson));
    assert.equal(crJson.orderId, "4242");
    assert.equal(crJson.projectName, "Leasing Abholung");

    const o = posted[0];
    assert.equal(o.customerOrderNumber, "C0000000000000001");
    assert.equal(o.internalDesignation, "Erika Musterfrau");
    assert.equal(o.bodyOutroduction, "Keine Rechnung im Sinne des § 14 UStG. Die Abrechnung erfolgt durch Gutschrift des Leasinggebers.");
    assert.equal(o.address.id, "777");
    assert.equal(o.documentAddress.name, "PEAC (Germany) GmbH");
    assert.deepEqual(o.deviatingShipToAddress, { name: "Erika Musterfrau", street: "Musterstraße 12", zipCode: "47058", city: "Duisburg", country: "DE", email: "erika.musterfrau@example.com" });
    assert.equal(masterAddresses.length, 1);
    assert.deepEqual(masterAddresses[0], { type: "masterdata", name: "Erika Musterfrau", street: "Musterstraße 12", zip: "47058", city: "Duisburg", country: "DE" });
    assert.deepEqual(o.tags.map((t: any) => t.title), ["Business Bike"]);
    assert.deepEqual(o.project, { id: "6" });
    const first = o.lineItems[0];
    assert.deepEqual(first.price, { net: { amount: (2499 / 1.19).toFixed(4), currency: "EUR" } });
    const discount = o.lineItems.at(-1);
    assert.equal(discount.price.net.amount, (-160.56 / 1.19).toFixed(4)); // 6 % von 2676 (netto)
    assert.equal(discount.price.gross, undefined); // kein gross ohne XGL Tax Engine
    assert.equal(o.lineItems.length, 5);

    // zweiter Versuch -> Dublette
    assert.equal((await call("/leasing/create", { url, order: ex.order, lines: chosen, projectId: "6" })).status, 409);

    // Jobrad ueber KI-Parser + KI-Zubehoer-Mapping
    process.env.GEMINI_API_KEY = "test-gemini-key";
    const jrUrl = "https://fachhandel.jobrad.org/orders/FHA-9999999";
    const jrEx: any = await (await call("/leasing/extract", { url: jrUrl, text: "JobRad Fachhandelsportal Auftrag FHA-9999999 Max Mustermann Clayton O2 Active 60cm Brooks B67 Stem Tracker" })).json();
    assert.equal(jrEx.provider.name, "Jobrad");
    assert.equal(jrEx.provider.discountPercent, 7);
    assert.equal(jrEx.suggestedProjectId, null); // kein Versand im Auftrag -> Projektauswahl im Popup Pflicht
    assert.equal(jrEx.lines[0].productId, activeLargeId);
    assert.equal(jrEx.lines[1].productId, brooksBundleId);
    assert.equal(jrEx.lines[2].productId, gpsId);

    const jrCr = await call("/leasing/create", {
      url: jrUrl,
      order: { ...jrEx.order, customer: { ...jrEx.order.customer, address: null } }, // keine Lieferadresse im Portal -> automatisch "Lieferadresse klären"
      lines: jrEx.lines,
      projectId: "7", // Leasing Versand
      clarifyShippingAddress: true,
      providerConfig: jrEx.provider,
    });
    assert.equal(jrCr.status, 200);
    const jrPosted = posted[1];
    assert.equal(jrPosted.customerOrderNumber, "FHA-9999999");
    assert.equal(jrPosted.internalDesignation, "Max Mustermann");
    assert.equal(jrPosted.bodyOutroduction, "Keine Rechnung im Sinne des § 14 UStG. Die Abrechnung erfolgt durch Gutschrift des Leasinggebers.");
    assert.equal(jrPosted.documentAddress.name, "JobRad GmbH");
    assert.deepEqual(jrPosted.deviatingShipToAddress, { name: "Max Mustermann", country: "DE", email: "max@example.com" });
    assert.deepEqual(jrPosted.tags.map((t: any) => t.title), ["Jobrad", "Lieferadresse klären"]);
    assert.equal(masterAddresses.length, 1); // bei ungeklaerter Lieferadresse kein Masterdata-Write
    assert.deepEqual(jrPosted.project, { id: "7" });
    assert.equal(jrPosted.lineItems.at(-1).price.net.amount, (-round2(2638 * 0.07) / 1.19).toFixed(4));

    console.log("Endpunkte OK (BusinessBike + Jobrad KI-Mapping + Projekt + Dubletten-Schutz + Auth)");
  } finally {
    server.close();
  }
}

endpoints().catch(err => { console.error(err); process.exit(1); });
