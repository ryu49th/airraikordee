import { useSyncExternalStore } from "react";

export type Panel = "details" | "members";
export type DetailsTab = "history" | "device" | "alerts" | "settings";

const tabletQuery = "(min-width: 744px)";
export const CONTROL_CENTRE_QUERY = "(min-width: 1024px) and (min-height: 720px)";
const isNarrow = () => false;
const subscribePhone = () => () => {};

function viewportLayout(media: string) {
  const subscribe = (update: () => void) => {
    const query = window.matchMedia(media);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  };
  const matches = () => window.matchMedia(media).matches;
  return { subscribe, matches };
}

const tablet = viewportLayout(tabletQuery);
const desktop = viewportLayout(CONTROL_CENTRE_QUERY);

export function useWideLayout(phone: boolean) {
  return useSyncExternalStore(phone ? subscribePhone : tablet.subscribe, phone ? isNarrow : tablet.matches, isNarrow);
}

export function useControlCentre(phone: boolean) {
  return useSyncExternalStore(phone ? subscribePhone : desktop.subscribe, phone ? isNarrow : desktop.matches, isNarrow);
}

export function visiblePanel(wide: boolean, selected: Panel | null | undefined) {
  return selected === undefined ? (wide ? "details" : null) : selected;
}
