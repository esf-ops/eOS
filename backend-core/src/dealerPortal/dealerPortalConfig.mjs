/** Dealer Portal flags. Everything is OFF unless DEALER_PORTAL_API_ENABLED is exactly "1". */
export const DEALER_PORTAL_FLAG = "DEALER_PORTAL_API_ENABLED";

export function isDealerPortalApiEnabled(env = process.env) {
  return String(env?.[DEALER_PORTAL_FLAG] ?? "").trim() === "1";
}
