import { useState, useEffect, useCallback, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

/**
 * Custom React Hook to detect if the viewport is mobile or tablet size (<= 1024px).
 * SSR-safe: Defaults to false on the server side to avoid hydration mismatch.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const media = window.matchMedia("(max-width: 1024px)");

    // Set initial value on mount
    setIsMobile(media.matches);

    const listener = (e: MediaQueryListEvent) => {
      setIsMobile(e.matches);
    };

    // Support both modern addEventListener and legacy addListener
    if (media.addEventListener) {
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    } else {
      media.addListener(listener);
      return () => media.removeListener(listener);
    }
  }, []);

  return isMobile;
}

export interface LiveSessionState extends Record<string, unknown> {
  id: string;
  title: string;
  pin?: string;
  phase: string;
  total: number;
  current_index: number;
  team_mode: boolean;
  restrict_to_course: boolean;
  /** Sent to the host only. */
  allow_guests?: boolean;
  /** Client Date.now() when this response arrived; with the server `now` it gives the clock offset at fetch time. */
  fetchedAt?: number;
  me: {
    userId: string;
    isHost: boolean;
    [key: string]: unknown;
  };
}

export type LiveSessionError = Error & { status?: number };

export interface UseLiveSessionOptions {
  isHost?: boolean;
  /** Player without an account (page /play): guest API and polling only, no Realtime channel. */
  guest?: boolean;
}

// Guests open no Realtime channel (the plan's connection and message quotas are for signed-in clients): they only poll.
const GUEST_POLL_MS = 2000;
// Signed-in clients poll only while their channel is not SUBSCRIBED.
const FALLBACK_POLL_MS = 5000;
const FETCH_TIMEOUT_MS = 15000;
const MAX_BACKOFF_MS = 15000;

export interface UseLiveSessionResult {
  state: LiveSessionState | null;
  error: LiveSessionError | null;
  refresh: () => Promise<LiveSessionState | null>;
  /** Ask every other client on the session channel to refetch state. */
  signal: () => void;
}

/**
 * Hook to manage live quiz session state with Supabase Realtime signals.
 * Subscribes to postgres_changes on live_sessions and (for host) live_players,
 * using realtime events as signals to refetch GET /api/live/[id]/state.
 * Guests only poll GET /api/play/[id]/state.
 */
export function useLiveSession(
  id: string | string[] | null | undefined,
  { isHost = false, guest = false }: UseLiveSessionOptions = {}
): UseLiveSessionResult {
  const [state, setState] = useState<LiveSessionState | null>(null);
  const [error, setError] = useState<LiveSessionError | null>(null);
  const requestSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const pendingRef = useRef(0);
  const failuresRef = useRef(0); // consecutive failed requests
  const subscribeRef = useRef<(() => void) | null>(null);
  const signalRef = useRef<(() => void) | null>(null);

  const fetchState = useCallback(async (): Promise<LiveSessionState | null> => {
    if (!id) return null;
    const requestSeq = ++requestSeqRef.current;
    pendingRef.current++;
    // A hung request would block polling forever. Not AbortSignal.timeout: older school tablets lack it.
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(new Error("หมดเวลาเชื่อมต่อ กรุณาลองใหม่")), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`${guest ? "/api/play" : "/api/live"}/${id}/state`, {
        cache: "no-store",
        signal: abort.signal,
      });
      const fetchedAt = Date.now();
      if (!res.ok) {
        failuresRef.current++;
        const errJson: unknown = await res.json().catch(() => ({}));
        const errMsg =
          typeof errJson === "object" &&
          errJson !== null &&
          "error" in errJson &&
          typeof (errJson as { error: unknown }).error === "string"
            ? (errJson as { error: string }).error
            : `HTTP ${res.status}`;
        const err: LiveSessionError = new Error(errMsg);
        err.status = res.status;
        if (requestSeq < appliedSeqRef.current) return null;
        appliedSeqRef.current = requestSeq;
        setError(err);
        return null;
      }
      const data = { ...((await res.json()) as LiveSessionState), fetchedAt };
      if (requestSeq < appliedSeqRef.current) return null;
      failuresRef.current = 0;
      appliedSeqRef.current = requestSeq;
      setState(data);
      setError(null);
      subscribeRef.current?.();
      return data;
    } catch (e) {
      failuresRef.current++;
      if (requestSeq < appliedSeqRef.current) return null;
      appliedSeqRef.current = requestSeq;
      setError(e instanceof Error ? e : new Error(String(e)));
      return null;
    } finally {
      clearTimeout(timeout);
      pendingRef.current--;
    }
  }, [id, guest]);

  useEffect(() => {
    if (!id) return;

    let active = true;
    let channel: RealtimeChannel | null = null;
    let subscribed = false;
    let signalTimer: ReturnType<typeof setTimeout> | null = null;
    let signalAt = 0; // when signalTimer fires
    let lastSignalFetch = Date.now();

    // Keep a trailing refetch during bursts without starving a continuous stream. A pending refetch only ever moves
    // earlier, so a long spread delay cannot hold back the next question.
    const scheduleRefetch = (spreadMs = 0) => {
      if (!active) return;
      const now = Date.now();
      const at = Math.max(now + spreadMs, lastSignalFetch + 200);
      if (signalTimer !== null) {
        if (at >= signalAt) return;
        clearTimeout(signalTimer);
      }
      signalAt = at;
      signalTimer = setTimeout(() => {
        signalTimer = null;
        if (!active) return;
        lastSignalFetch = Date.now();
        fetchState();
      }, at - now);
    };

    // A whole room hears the same event: players spread their refetches, the host reacts at once. A question gets
    // the small spread because answer speed scores.
    const onSessionChange = (payload: { new: object }) => {
      const phase = (payload.new as { phase?: string }).phase;
      scheduleRefetch(isHost ? 0 : Math.random() * (phase === "question" ? 500 : 2000));
    };
    const onPlayersChanged = () => {
      if (isHost) return scheduleRefetch();
      // One draw per pending refetch (re-drawing on every join would converge on the minimum). Above the lobby cache.
      if (signalTimer === null) scheduleRefetch(1000 + Math.random() * 3000);
    };

    // Subscribe on the first successful fetch, including manual retries.
    // (RLS on live_sessions requires host_id = me or membership in live_players)
    subscribeRef.current = () => {
      if (guest || !active || channel) return;

      let announced = false;
      const ch = supabase.channel(`public:live_session_${id}`);
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "live_sessions",
          filter: `id=eq.${id}`,
        },
        onSessionChange
      );
      ch.on(
        "broadcast",
        {
          event: "players-changed",
        },
        onPlayersChanged
      );

      if (isHost) {
        ch.on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "live_players",
            filter: `session_id=eq.${id}`,
          },
          () => scheduleRefetch()
        );
        ch.on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "live_players",
            filter: `session_id=eq.${id}`,
          },
          () => scheduleRefetch()
        );
        ch.on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "live_answers",
            filter: `session_id=eq.${id}`,
          },
          () => scheduleRefetch()
        );
      }

      channel = ch;
      signalRef.current = () => {
        ch.send({ type: "broadcast", event: "players-changed", payload: {} });
      };
      ch.subscribe((status) => {
        // Called again on CHANNEL_ERROR / TIMED_OUT / CLOSED, and on SUBSCRIBED after a rejoin.
        subscribed = status === "SUBSCRIBED";
        if (!active || !subscribed) return;
        fetchState();
        if (!isHost && !announced) {
          announced = true;
          ch.send({
            type: "broadcast",
            event: "players-changed",
            payload: {},
          });
        }
      });
    };

    fetchState();

    // One poll at a time, backing off while requests fail. Guests start at a random offset so a room does not align.
    const pollMs = guest ? GUEST_POLL_MS : FALLBACK_POLL_MS;
    const poll = async () => {
      // A subscribed client polls only to recover from a failed refetch: no other event may come until the next phase.
      if ((!subscribed || failuresRef.current > 0) && !document.hidden && pendingRef.current === 0) {
        const next = await fetchState();
        if (next?.phase === "ended") return;
      }
      if (active) pollTimer = setTimeout(poll, Math.min(pollMs * 2 ** failuresRef.current, MAX_BACKOFF_MS));
    };
    let pollTimer = setTimeout(poll, guest ? Math.random() * pollMs : pollMs);

    return () => {
      active = false;
      clearTimeout(pollTimer);
      subscribeRef.current = null;
      signalRef.current = null;
      if (signalTimer !== null) clearTimeout(signalTimer);
      // Invalidate responses from this subscription after an id change/unmount.
      appliedSeqRef.current = ++requestSeqRef.current;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [id, isHost, guest, fetchState]);

  const signal = useCallback(() => signalRef.current?.(), []);

  return { state, error, refresh: fetchState, signal };
}
