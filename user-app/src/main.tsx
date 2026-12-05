import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { trackInputModality } from "./lib/inputModality";

trackInputModality();

// VITE_DEV_MODE=true builds the demo with pretend data; any other value leaves it out of the bundle
const load = import.meta.env.VITE_DEV_MODE === "true" ? () => import("./App") : () => import("./real/RealApp");
void load().then(({ default: Root }) => createRoot(document.getElementById("root")!).render(<StrictMode><ErrorBoundary><Root /></ErrorBoundary></StrictMode>));
