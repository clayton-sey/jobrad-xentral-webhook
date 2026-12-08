import assert from "node:assert/strict";
import { parseTypeformSubmission } from "./typeform-parser";
import { buildJobradOfferPayload } from "./jobrad-connect";
import { buildHeuristicAutofillPlan, resetOfferStoreForTests } from "./leasing-offers";
import type { ScannedFormField } from "./leasing-offers";

resetOfferStoreForTests();

// 1) JobRad Typeform-Anfrage MIT Korb -> Korb automatisch ausgeschlossen + Notiz gesetzt
const jobradTypeformPayload = {
  event_id: "evt_01TESTJOBRAD",
  event_type: "form_response",
  form_response: {
    form_id: "XoFRHsaH",
    token: "resp_jr_001",
    submitted_at: "2026-12-08T14:30:00Z",
    answers: [
      {
        type: "contact_info",
        field: { id: "22IvFzuu5aPi" },
        contact_info: { first_name: "Anna", last_name: "Beispiel" },
      },
      {
        type: "email",
        field: { id: "bTuNu4ctUgV1" },
        email: "anna.beispiel@firma.de",
      },
      {
        type: "choice",
        field: { id: "3eYEd7u8JMA2" },
        choice: { label: "Clayton O2 - Comfort" },
      },
      {
        type: "choice",
        field: { id: "uNyN5A63zYdc" },
        choice: { label: "LARGE | Rahmengröße 55 Körpergröße: 175 - 195cm" },
      },
      {
        type: "choices",
        field: { id: "V1ZEGmuHZ48q" },
        choices: {
          labels: [
            "Racktime Gepäckträger",
            "GPS Tracker",
            "ABUS Rahmenschloss + Kette",
            "Korb vorne",
          ],
        },
      },
      {
        type: "choice",
        field: { id: "V90ijmI1NoW8" },
        choice: { label: "Jobrad" },
      },
      {
        type: "choice",
        field: { id: "VlUmBzUbvSZQ" },
        choice: { label: "Standardversand nach Hause | 59,00_€_" },
      },
    ],
  },
};

const jrInq = parseTypeformSubmission(jobradTypeformPayload);
assert.equal(jrInq.provider, "Jobrad");
assert.equal(jrInq.customer.firstName, "Anna");
assert.equal(jrInq.customer.lastName, "Beispiel");
assert.equal(jrInq.customer.email, "anna.beispiel@firma.de");
assert.equal(jrInq.bike.sku, "CLYCOM55");
assert.equal(jrInq.bike.size, "Large (55)");
assert.equal(jrInq.delivery.withShipping, true);
assert.equal(jrInq.delivery.shippingCostGross, 59);
assert.equal(jrInq.accessories.length, 4);

const basket = jrInq.accessories.find((a) => a.sku === "CLYKV");
assert.ok(basket);
assert.equal(basket.jobradLeasable, false);
assert.equal(basket.includedInOffer, false, "Korb muss bei JobRad automatisch ausgeschlossen sein");
assert.match(jrInq.notes, /Körbe sind bei Jobrad nicht leasingfähig/);

// Teste Gratis-Gepaecktraeger (priceGross=0, listPriceGross=69) im JobRad-Payload
const rack = jrInq.accessories.find((a) => a.sku === "CLYRCKTG")!;
rack.priceGross = 0;

const jrApiPayload = buildJobradOfferPayload(jrInq, false);
assert.equal(jrApiPayload.product.bidexCode, "123010");
assert.equal(jrApiPayload.product.brandName, "Clayton");
assert.equal(jrApiPayload.product.modelName, "Clayton O2 - Comfort");
assert.equal(jrApiPayload.product.size, "Large (55)");
assert.equal(jrApiPayload.product.color, null, "Farbe muss leer (null) sein");
assert.equal(jrApiPayload.product.priceGross, 2499);
assert.equal(jrApiPayload.accessory.length, 3, "Nur 3 leasingfaehige Zubehoerteile duerfen an JobRad gehen");
assert.equal(jrApiPayload.accessory[0].priceGross, 0);
assert.equal(jrApiPayload.accessory[0].listPriceGross, 69);
assert.equal(jrApiPayload.withShipping, true);
assert.equal(jrApiPayload.shippingCostGross, 59);

// 2) Bikeleasing.de Typeform-Anfrage MIT Nutzer-ID, Fachhaendler & Korb -> Korb bleibt aktiv!
const bikeleasingPayload = {
  form_response: {
    form_id: "XoFRHsaH",
    token: "resp_bl_002",
    submitted_at: "2026-12-08T15:00:00Z",
    answers: [
      { type: "text", field: { id: "HcZkYATmLmyY" }, text: "Lukas" },
      { type: "text", field: { id: "dbMiNSfEMFL6" }, text: "Weber" },
      { type: "email", field: { id: "bTuNu4ctUgV1" }, email: "l.weber@agentur.de" },
      { type: "choice", field: { id: "3eYEd7u8JMA2" }, choice: { label: "Clayton O2 - Active" } },
      { type: "choice", field: { id: "kEwySKxCzzjD" }, choice: { label: "MEDIUM | Rahmengröße 54 | Körpergröße: 170 - 185cm" } },
      { type: "choices", field: { id: "YcBIrXFkMcQv" }, choices: { labels: ["Front Gepäckträger", "Korb vorne", "Brooks B67"] } },
      { type: "choice", field: { id: "V90ijmI1NoW8" }, choice: { label: "Bikeleasing.de" } },
      { type: "text", field: { id: "EA1ORshUrodl" }, text: "BL-998877" },
      { type: "choice", field: { id: "VlUmBzUbvSZQ" }, choice: { label: "Lieferung & Montage bei einem Fachhändler | 59,00_€_" } },
      { type: "choice", field: { id: "noRZWPOllWhR" }, choice: { label: "Köln · Premiumrad | Hermeskeiler Str. 13A" } },
      { type: "text", field: { id: "mQ8tEn7rgAXi" }, text: "Bitte braunen Sattel montieren" },
    ],
  },
};

const blInq = parseTypeformSubmission(bikeleasingPayload);
assert.equal(blInq.provider, "Bikeleasing.de");
assert.equal(blInq.bike.sku, "CLYO2ACTM54");
assert.equal(blInq.portalMeta.bikeleasingUserId, "BL-998877");
assert.equal(blInq.portalMeta.customerComment, "Bitte braunen Sattel montieren");
assert.equal(blInq.delivery.mode, "dealer_pickup");
assert.equal(blInq.delivery.dealerPartner, "Köln · Premiumrad | Hermeskeiler Str. 13A");
assert.equal(blInq.accessories.find((a) => a.sku === "CLYKV")?.includedInOffer, true);

// 3) Heuristik-Autofill fuer Nicht-API-Portal testen
const mockFields: ScannedFormField[] = [
  { fieldId: "f1", tag: "input", type: "text", label: "Nutzer-ID" },
  { fieldId: "f2", tag: "input", type: "email", label: "E-Mail-Adresse" },
  { fieldId: "f3", tag: "select", label: "Fahrradtyp", options: [{ value: "", text: "Bitte wählen" }, { value: "pedelec_25", text: "Pedelec bis 25 km/h" }] },
  { fieldId: "f4", tag: "input", type: "text", label: "Marke / Hersteller" },
  { fieldId: "f5", tag: "input", type: "text", label: "Modellbezeichnung" },
  { fieldId: "f6", tag: "input", type: "text", label: "UVP brutto (€)" },
  { fieldId: "f7", tag: "input", type: "number", label: "Verkaufspreis" },
];

const plan = buildHeuristicAutofillPlan(blInq, mockFields);
const byFid = new Map(plan.map((p) => [p.fieldId, p.value]));
assert.equal(byFid.get("f1"), "BL-998877");
assert.equal(byFid.get("f2"), "l.weber@agentur.de");
assert.equal(byFid.get("f3"), "pedelec_25");
assert.equal(byFid.get("f4"), "Clayton");
assert.equal(byFid.get("f5"), "Clayton O2 - Active");
assert.equal(byFid.get("f6"), "2499,00");
assert.equal(byFid.get("f7"), "2499.00");

console.log("ALL LEASING OFFER TESTS PASSED ✓");
