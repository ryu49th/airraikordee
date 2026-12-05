import { Component, type ReactNode } from "react";

declare global { interface Window { showAppError?: (error: unknown) => void } }

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { window.showAppError?.(error); }
  render() { return this.state.failed ? null : this.props.children; }
}
