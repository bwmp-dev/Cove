import { useCallback, useSyncExternalStore } from "react";

// Chooses between layouts that differ in structure, not just styling, such as a side inspector
// on wide screens and a sheet on phones. jsdom has no matchMedia, so tests get the narrow layout.
export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (callback: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", callback);
      return () => list?.removeEventListener("change", callback);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query).matches ?? false,
    () => false,
  );
}
