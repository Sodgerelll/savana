// Recovering from a deploy that happened while the page was open.
//
// Every build gives its code-split chunks new hashed names and the old ones are gone from
// the server. A visitor who loaded the site before the deploy still runs the old index, so
// the first lazy page they open asks for a chunk that no longer exists and the import fails
// ("Importing a module script failed" in Safari, "Failed to fetch dynamically imported
// module" in Chrome). Loading the page again picks up the new build — so we do that, once.

import { lazy, type ComponentType, type LazyExoticComponent } from "react";

const RELOAD_KEY = "savana:chunk-reload-at";
/** A second failure this soon after a reload is not a stale build; let it surface. */
const RELOAD_COOLDOWN_MS = 30_000;
/** Set once this page has asked to be reloaded; it is on its way out. */
let reloading = false;

export function isChunkLoadError(error: unknown): boolean {
  const message = String((error as Error)?.message ?? error ?? "");
  return /Loading chunk|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(
    message,
  );
}

/** Reloads the page unless it was just reloaded for this reason. True when a reload started. */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // Storage blocked (private mode): without a guard a reload could loop, so don't.
    return false;
  }
  reloading = true;
  window.location.reload();
  return true;
}

/**
 * The loader `lazyWithReload` hands to React.lazy: the import, made safe for a stale build.
 * Settles with the module, stays pending while the page reloads, or rejects.
 */
export function withReload<T>(factory: () => Promise<{ default: T }>): () => Promise<{ default: T }> {
  // The page is going away; keep Suspense showing its fallback until it does.
  const untilReload = () => new Promise<{ default: T }>(() => undefined);
  return () =>
    factory().then(
      (module) => {
        // installChunkReload cancels vite:preloadError to reload instead, and a cancelled
        // preload error makes Vite resolve the import with undefined rather than throw.
        // Handing that to React.lazy crashes the page ("reading 'default'") moments
        // before the reload would have replaced it.
        if (module) return module;
        if (reloading || reloadForNewBuild()) return untilReload();
        throw new Error("Failed to fetch dynamically imported module");
      },
      (error: unknown) => {
        if (isChunkLoadError(error) && (reloading || reloadForNewBuild())) return untilReload();
        throw error;
      },
    );
}

/** `React.lazy` that reloads onto the new build when its chunk has been deployed away. */
export function lazyWithReload<T extends ComponentType<any>>( // eslint-disable-line @typescript-eslint/no-explicit-any
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(withReload(factory));
}

/** Vite's own signal that a preloaded chunk or stylesheet failed to load. */
export function installChunkReload(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadForNewBuild()) event.preventDefault();
  });
}
