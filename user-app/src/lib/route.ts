export type Route = "register" | "add" | null;

// LIFF opens the endpoint with ?liff.state=/add first and only rewrites the path after liff.init, so both forms are read.
export function routeOf(url: { pathname: string; search: string; hash: string }): Route {
  const state = new URLSearchParams(url.search).get("liff.state") ?? "";
  for (const part of [state, url.hash.replace(/^#/, ""), url.pathname]) {
    const last = part.split("?")[0].split("/").filter(Boolean).pop();
    if (last === "register" || last === "add") return last;
  }
  return null;
}

export function isLinkedAddRoute(route: Route, houseId: string | null) {
  return route === "add" && houseId !== null;
}
