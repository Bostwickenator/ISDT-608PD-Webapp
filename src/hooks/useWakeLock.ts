import { useCallback, useEffect, useRef, useState } from 'react';

export function isWakeLockSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof navigator.wakeLock?.request === 'function'
  );
}

/**
 * Keeps the device screen awake while `enabled` is true using the Screen Wake Lock API.
 * Automatically re-acquires the lock when returning to the tab (`visibilitychange`),
 * since mobile browsers (including Android Chrome) release wake locks when backgrounded.
 */
export function useWakeLock(enabled: boolean) {
  const supported = isWakeLockSupported();
  const [isActive, setIsActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const enabledRef = useRef(enabled);
  const requestingRef = useRef(false);

  enabledRef.current = enabled;

  const releaseLock = useCallback(async () => {
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    setIsActive(false);
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // ignore release errors
      }
    }
  }, []);

  const acquireLock = useCallback(async () => {
    if (!supported || !enabledRef.current || requestingRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (sentinelRef.current && !sentinelRef.current.released) {
      setIsActive(true);
      return;
    }

    requestingRef.current = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');

      // If disabled while the request was in flight, release immediately
      if (!enabledRef.current) {
        await sentinel.release().catch(() => {});
        setIsActive(false);
        return;
      }

      sentinelRef.current = sentinel;
      setIsActive(true);
      setError(null);

      const handleRelease = () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
        }
        setIsActive(false);
      };
      sentinel.addEventListener('release', handleRelease, { once: true });
    } catch (err) {
      setIsActive(false);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      requestingRef.current = false;
    }
  }, [supported]);

  useEffect(() => {
    if (!supported) return;

    if (enabled) {
      acquireLock();
    } else {
      releaseLock();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && enabledRef.current) {
        acquireLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      releaseLock();
    };
  }, [enabled, supported, acquireLock, releaseLock]);

  return {
    supported,
    isActive,
    error,
  };
}
