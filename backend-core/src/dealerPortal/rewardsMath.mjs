/** ESF Rewards math. Integer cents and basis points only (200 bps = 2%). */

/** Rounds half up to the cent. */
export function rewardCents(baseCents, rateBps) {
  return Math.floor((baseCents * rateBps + 5000) / 10000);
}

/** Accepts "4,812.50" or 4812.5. Returns integer cents or null. */
export function parseDollarsToCents(raw) {
  const s = String(raw ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const [d, c = ""] = s.split(".");
  return Number(d) * 100 + Number(c.padEnd(2, "0"));
}

export function normalizeInvoiceNumber(raw) {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^(INVOICE|INV)(?=\d)/, "")
    .replace(/^0+(?=.)/, "");
}

/** Calendar date in ESF's operating timezone, so late-evening submissions land in the right month. */
export function centralDate(now = new Date(), timeZone = "America/Chicago") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}



/** SSN / EIN shaped text. Used to refuse tax IDs in free-text fields. */
export function looksLikeTaxId(text) {
  return /(^|[^0-9])([0-9]{3}[- ]?[0-9]{2}[- ]?[0-9]{4}|[0-9]{2}[- ]?[0-9]{7})([^0-9]|$)/.test(String(text ?? ""));
}
