export type LiffState = "line" | "browser" | "off" | "failed";
export interface Liff { init(o: { liffId: string }): Promise<void>; isInClient(): boolean }

const SDK = "https://static.line-scdn.net/liff/edge/2/sdk.js";

function loadSdk(): Promise<Liff> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK;
    s.onload = () => resolve((window as unknown as { liff: Liff }).liff);
    s.onerror = () => reject(new Error("LIFF SDK not loaded"));
    document.head.appendChild(s);
  });
}

export async function startLiff(liffId: string | undefined, load: () => Promise<Liff> = loadSdk): Promise<LiffState> {
  if (!liffId) return "off";
  try {
    const liff = await load();
    await liff.init({ liffId });
    return liff.isInClient() ? "line" : "browser";
  } catch {
    return "failed";
  }
}
