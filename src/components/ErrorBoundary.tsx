import { Component, type ReactNode } from "react";
import { reportClientError } from "../lib/errorLogs";
import { isChunkLoadError } from "../lib/chunkReload";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: { componentStack: string }) {
    console.error("[ErrorBoundary]", error, info.componentStack);
    // A chunk that will not load even after lazyWithReload's reload is the visitor's
    // connection, not our code: worth seeing, but as a warning.
    const staleBuild = isChunkLoadError(error);
    reportClientError({
      severity: staleBuild ? "warning" : "error",
      source: window.location.pathname.startsWith("/account") ? "admin" : "storefront",
      action: "react/render",
      error,
      message: "A page crashed while rendering",
      context: { componentStack: info.componentStack.trim().split(/\r?\n/).slice(0, 6).join(" | ") },
    });
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const staleBuild = isChunkLoadError(this.state.error);

    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1rem",
          padding: "2rem",
          textAlign: "center",
          fontFamily: "sans-serif",
        }}
      >
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, color: "#111" }}>
          Алдаа гарлаа
        </h2>
        <p style={{ color: "#555", maxWidth: "480px" }}>
          {staleBuild
            ? "Хуудсыг ачаалж чадсангүй. Интернет холболтоо шалгаад хуудсыг дахин ачааллана уу."
            : this.state.error?.message ?? "Тодорхойгүй алдаа гарлаа. Хуудсыг дахин ачааллана уу."}
        </p>
        <button
          onClick={() => (staleBuild ? window.location.reload() : this.setState({ hasError: false, error: null }))}
          style={{
            padding: "0.6rem 1.5rem",
            borderRadius: "0.75rem",
            background: "#1a6b3a",
            color: "#fff",
            border: "none",
            cursor: "pointer",
            fontWeight: 500,
          }}
        >
          {staleBuild ? "Дахин ачаалах" : "Дахин оролдох"}
        </button>
      </div>
    );
  }
}
