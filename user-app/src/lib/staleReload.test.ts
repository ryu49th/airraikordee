import html from "../../index.html?raw";
import { describe, expect, it, vi } from "vitest";

const script = html.match(/<script id="stale-reload">([\s\S]*?)<\/script>/)![1];

function page(storage: Map<string, string>) {
  const on: Record<string, (e: unknown) => void> = {};
  const reload = vi.fn();
  const shown: { id?: string }[] = [];
  const el = () => ({ style: {}, setAttribute() {}, appendChild() {} });
  const document = { createElement: el, getElementById: (id: string) => shown.find((n) => n.id === id), body: { appendChild: (n: { id?: string }) => shown.push(n) } };
  new Function("window", "document", "location", "sessionStorage", script)(
    { addEventListener: (name: string, f: (e: unknown) => void) => { on[name] = f; } }, document, { reload },
    { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
  );
  return { on, reload, shown };
}

describe("stale chunk reload", () => {
  it("reloads once, then shows the fallback", () => {
    const storage = new Map<string, string>();
    const first = page(storage);
    first.on["vite:preloadError"]({ preventDefault() {} });
    expect(first.reload).toHaveBeenCalledOnce();
    const second = page(storage);
    second.on.error({ target: { tagName: "SCRIPT", type: "module" } });
    second.on.error({ target: { tagName: "SCRIPT", type: "module" } });
    expect(second.reload).not.toHaveBeenCalled();
    expect(second.shown).toHaveLength(1);
  });

  it("ignores other errors", () => {
    const p = page(new Map());
    p.on.error({ target: { tagName: "IMG" } });
    expect(p.reload).not.toHaveBeenCalled();
  });
});
