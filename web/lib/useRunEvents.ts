"use client";

import { useEffect, useRef, useState } from "react";
import { eventsUrl } from "./api";
import type { RunEvent } from "./types";

/**
 * Subscribes to a run's Server-Sent Events stream. The backend first replays every saved event,
 * then sends new ones live. EventSource reconnects by itself and resumes from the last event id.
 */
export function useRunEvents(runId: number | null, onEvent?: (event: RunEvent) => void) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (runId == null) return;
    const source = new EventSource(eventsUrl(runId));
    const seen = new Set<number>();
    // events arriving in the same tick are batched into one state update
    let pending: RunEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.onmessage = (message) => {
      const event = JSON.parse(message.data) as RunEvent;
      if (seen.has(event.id)) return;
      seen.add(event.id);
      pending.push(event);
      onEventRef.current?.(event);
      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          const batch = pending;
          pending = [];
          flushTimer = null;
          setEvents((previous) => [...previous, ...batch]);
        }, 50);
      }
    };

    return () => {
      source.close();
      if (flushTimer) clearTimeout(flushTimer);
      setEvents([]);
      setConnected(false);
    };
  }, [runId]);

  return { events, connected };
}

/** Calls `fn` at most once per `ms`, always running the last call. */
export function useThrottled(fn: () => void, ms: number) {
  const fnRef = useRef(fn);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return () => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      fnRef.current();
    }, ms);
  };
}
