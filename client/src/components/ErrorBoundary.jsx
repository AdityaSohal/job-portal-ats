import { Component } from "react";
import { Logo } from "./Logo";
import { buttonClass } from "./ui";

// Catches a crash in any page so the whole app doesn't turn into a blank screen
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error("A page crashed:", error, info?.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid-paper grid min-h-screen place-items-center px-5">
        <div className="max-w-md text-center">
          <Logo />
          <h1 className="mt-10 text-2xl font-extrabold tracking-tight">Something went wrong</h1>
          <p className="mt-2 text-ink/70">This page ran into a problem. Your data is safe. Reload the page, or go back to the start.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button type="button" className={buttonClass("primary")} onClick={() => window.location.reload()}>
              Reload
            </button>
            <button type="button" className={buttonClass("secondary")} onClick={() => window.location.assign("/")}>
              Go to home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
