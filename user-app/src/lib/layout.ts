import { useSyncExternalStore } from "react";

export type Panel = "details" | "members";

const tabletQuery = "(min-width: 744px)";
const subscribe = (update: () => void) => {
  const query = window.matchMedia(tabletQuery);
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
};
const isWide = () => window.matchMedia(tabletQuery).matches;
const isNarrow = () => false;
const subscribePhone = () => () => {};

export function useWideLayout(phone: boolean) {
  return useSyncExternalStore(phone ? subscribePhone : subscribe, phone ? isNarrow : isWide, isNarrow);
}

export function visiblePanel(wide: boolean, selected: Panel | null | undefined) {
  return selected === undefined ? (wide ? "details" : null) : selected;
}
