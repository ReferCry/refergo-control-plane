import { useEffect, useRef, useState } from "react";

export interface VisibilityPollState {
  isVisible: boolean;
  lastPolledAt: Date | null;
}

/**
 * Polls `callback` on an interval while the document tab is visible,
 * pauses automatically when `document.hidden` is true, and triggers
 * an immediate catch-up tick when visibility returns.
 */
export function useVisibilityPoll(
  callback: () => Promise<void> | void,
  options: {
    enabled: boolean;
    intervalMs?: number;
  },
): VisibilityPollState {
  const { enabled, intervalMs = 10_000 } = options;
  const callbackRef = useRef(callback);
  const inFlightRef = useRef(false);
  const [isVisible, setIsVisible] = useState<boolean>(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );
  const [lastPolledAt, setLastPolledAt] = useState<Date | null>(null);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const runTick = async (): Promise<void> => {
      if (document.hidden || inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      try {
        await callbackRef.current();
        setLastPolledAt(new Date());
      } finally {
        inFlightRef.current = false;
      }
    };

    const handleVisibilityChange = (): void => {
      const visible = !document.hidden;
      setIsVisible(visible);
      if (enabled && visible) {
        void runTick();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    if (!enabled) {
      return () => {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      };
    }

    const timer = window.setInterval(() => {
      void runTick();
    }, intervalMs);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [enabled, intervalMs]);

  return { isVisible, lastPolledAt };
}
