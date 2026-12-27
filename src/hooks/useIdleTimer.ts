import { useCallback, useEffect, useRef } from "react";

export interface UseIdleTimerOptions {
  enabled: boolean;
  idleMinutes: number;
  onIdle: () => void;
}

export interface UseIdleTimerResult {
  resetIdle: () => void;
}

const POINTER_MOVE_THRESHOLD_PX = 12;
const POINTER_THROTTLE_MS = 250;

export function useIdleTimer({
  enabled,
  idleMinutes,
  onIdle,
}: UseIdleTimerOptions): UseIdleTimerResult {
  const timerRef = useRef<number | null>(null);
  const enabledRef = useRef(enabled);
  const delayMsRef = useRef(Math.max(1, idleMinutes) * 60_000);
  const onIdleRef = useRef(onIdle);
  const lastPointerRef = useRef<{ x: number; y: number; ts: number }>({
    x: 0,
    y: 0,
    ts: 0,
  });

  const safeIdleMinutes = Number.isFinite(idleMinutes)
    ? Math.max(1, Math.min(60, idleMinutes))
    : 5;

  enabledRef.current = enabled;
  delayMsRef.current = safeIdleMinutes * 60_000;
  onIdleRef.current = onIdle;

  const clearExistingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleTimer = useCallback(() => {
    clearExistingTimer();
    if (!enabledRef.current) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (enabledRef.current) {
        onIdleRef.current();
      }
    }, delayMsRef.current);
  }, [clearExistingTimer]);

  const resetIdle = useCallback(() => {
    lastPointerRef.current = { x: 0, y: 0, ts: 0 };
    scheduleTimer();
  }, [scheduleTimer]);

  useEffect(() => {
    if (!enabled) {
      clearExistingTimer();
      return;
    }

    lastPointerRef.current = { x: 0, y: 0, ts: 0 };
    scheduleTimer();

    const handleActivity = () => {
      scheduleTimer();
    };

    const handlePointerMove = (e: PointerEvent) => {
      const now = performance.now();
      const prev = lastPointerRef.current;
      if (now - prev.ts < POINTER_THROTTLE_MS) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (dx * dx + dy * dy <= POINTER_MOVE_THRESHOLD_PX * POINTER_MOVE_THRESHOLD_PX) {
        return;
      }
      lastPointerRef.current = { x: e.clientX, y: e.clientY, ts: now };
      scheduleTimer();
    };

    window.addEventListener("keydown", handleActivity, { passive: true });
    window.addEventListener("pointerdown", handleActivity, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("wheel", handleActivity, { passive: true });

    return () => {
      clearExistingTimer();
      window.removeEventListener("keydown", handleActivity);
      window.removeEventListener("pointerdown", handleActivity);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("wheel", handleActivity);
    };
  }, [enabled, safeIdleMinutes, scheduleTimer, clearExistingTimer]);

  return { resetIdle };
}
