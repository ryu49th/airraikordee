export function trackInputModality(doc: Document = document) {
  const root = doc.documentElement;
  doc.addEventListener("pointerdown", () => { root.dataset.input = "pointer"; }, true);
  doc.addEventListener("keydown", (e) => { if (!e.metaKey && !e.ctrlKey && !e.altKey) delete root.dataset.input; }, true);
}
