import * as Sentry from "@sentry/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import "./index.css";
import App from "./App.tsx";
import ArenaErrorFallback from "./components/ArenaErrorFallback";
import { savePendingRoom, takePendingRoom } from "./lib/guest";

if (!Sentry.getClient()) {
  const release = import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA?.trim();
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.PROD ? "production" : "development",
    ...(release ? { release } : {}),
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration(),
    ],
    tracesSampleRate: 1.0,
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
  });
}

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);

const clientId = import.meta.env.VITE_WORKOS_CLIENT_ID as string;
const redirectUri = import.meta.env.VITE_WORKOS_REDIRECT_URI as string;

/**
 * Production has no custom WorkOS auth domain, so refresh tokens cannot use
 * the secure cookie path AuthKit prefers. Enable devMode so tokens persist in
 * localStorage on the deployed site (and localhost) instead of being lost on
 * refresh.
 */
const authKitDevMode = true;

function onRedirectCallback(params: { state?: unknown }) {
  const state = params.state as { room?: string; mode?: string } | undefined;
  const fromState =
    typeof state?.room === "string" ? state.room.trim().toUpperCase() : null;
  const modeFromState = state?.mode === "ai" ? "ai" : "room";
  const stored = takePendingRoom();
  const pending = fromState
    ? { code: fromState, mode: modeFromState as "room" | "ai" }
    : stored;
  if (pending) {
    savePendingRoom(pending.code, pending.mode);
    const url = new URL(window.location.origin);
    url.searchParams.set("room", pending.code);
    if (pending.mode === "ai") url.searchParams.set("mode", "ai");
    window.history.replaceState({}, "", url.toString());
  } else {
    window.history.replaceState({}, "", "/");
  }
}

createRoot(document.getElementById("root")!, {
  onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
    console.warn("Uncaught error", error, errorInfo.componentStack);
  }),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
}).render(
  <StrictMode>
    <Sentry.ErrorBoundary
      fallback={({ resetError }) => (
        <ArenaErrorFallback resetError={resetError} />
      )}
    >
    <AuthKitProvider
      clientId={clientId}
      redirectUri={redirectUri}
      devMode={authKitDevMode}
      onRedirectCallback={onRedirectCallback}
    >
      <ConvexProviderWithAuthKit client={convex} useAuth={useAuth}>
        <App />
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
