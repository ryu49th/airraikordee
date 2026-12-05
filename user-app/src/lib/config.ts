export interface SiteConfig {
  firebaseConfig: Record<string, string>;
  liff?: { id: string; loginUrl: string } | null;
}

// public/config.js is written at deploy time and never committed
export async function loadConfig(url = "/config.js"): Promise<SiteConfig | null> {
  try {
    const m = await import(/* @vite-ignore */ url);
    return m.firebaseConfig?.databaseURL ? { firebaseConfig: m.firebaseConfig, liff: m.liff } : null;
  } catch {
    return null;
  }
}
