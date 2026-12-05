export interface LiffSdk {
  init(o: { liffId: string }): Promise<void>;
  isInClient(): boolean;
  isLoggedIn(): boolean;
  login(o?: { redirectUri?: string }): void;
  getIDToken(): string | null;
  isApiAvailable?(name: string): boolean;
  scanCodeV2?(): Promise<{ value: string | null }>;
}

/** Custom token for the account of the LINE user. null = LINE is redirecting to its login page. */
export async function lineToken(liff: LiffSdk, loginUrl: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return null; }
  const idToken = liff.getIDToken();
  if (!idToken) throw new Error("no id token");
  const r = await fetchFn(loginUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
  if (r.status === 401) { liff.login({ redirectUri: location.href }); return null; }
  if (!r.ok) throw new Error("sign-in failed " + r.status);
  return (await r.json()).token as string;
}
