import { normalizeClaimCode } from "./logic.js";

export type Scanner = () => Promise<string | null | undefined>;
let scanner: Scanner | null = null;
export const setScanner = (s: Scanner | null) => { scanner = s; };
export const getScanner = () => scanner;

/** A sticker QR holds either the bare code or a link ending in ?code=XXXX-XXXX. */
export function codeFromQr(text: string): string | null {
  const q = String(text || "").trim();
  const inUrl = /[?&#]code=([A-Za-z0-9-]+)/.exec(q);
  return normalizeClaimCode(inUrl ? inUrl[1] : q);
}

/** LIFF puts the original query inside liff.state, so look there as well as in the address itself. */
export function codeOf(url: { search: string; hash: string }): string | null {
  const state = new URLSearchParams(url.search).get("liff.state") ?? "";
  for (const part of [state, url.search, url.hash]) {
    const c = codeFromQr(part);
    if (c && /[?&#]code=/.test(part)) return c;
  }
  return null;
}
