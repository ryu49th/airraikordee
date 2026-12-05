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
export async function lineToken(liff: LiffSdk, loginUrl: string, fetchFn: typeof fetch = fetch, refreshUid?: string): Promise<string | null> {
  if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return null; }
  const idToken = liff.getIDToken();
  if (!idToken) throw new Error("no id token");
  const r = await fetchFn(loginUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, refreshUid }) });
  if (r.status === 401) { liff.login({ redirectUri: location.href }); return null; }
  if (!r.ok) throw new Error("sign-in failed " + r.status);
  return (await r.json()).token as string;
}

// a session saved before the account had its LINE picture never signs in again by itself inside LINE
export async function refreshLineProfile(user: { uid: string; photoURL: string | null }, liff: LiffSdk, loginUrl: string,
  hasLink: () => Promise<boolean>, signIn: (token: string) => Promise<unknown>, fetchFn: typeof fetch = fetch): Promise<void> {
  if (!user.uid.startsWith("line:") || user.photoURL || !liff.isInClient() || !liff.isLoggedIn()) return;
  if (!await hasLink()) return;
  const quiet: LiffSdk = { init: async () => {}, isInClient: () => true, isLoggedIn: () => true, login: () => {}, getIDToken: () => liff.getIDToken() };
  const token = await lineToken(quiet, loginUrl, fetchFn, user.uid);
  // never switch to another account behind the user's back
  if (token && JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).uid === user.uid) await signIn(token);
}
