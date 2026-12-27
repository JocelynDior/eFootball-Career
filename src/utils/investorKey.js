// Note: this key ships in the browser bundle, so it is not a real secret.
export const INVESTOR_KEY = "084509";

export function verifyInvestorKey(key) {
  return String(key || "").trim() === INVESTOR_KEY;
}
