// Realtime transport. One channel per room code.
// - Supabase Realtime (broadcast + presence) when env vars are set
// - BroadcastChannel fallback (same browser, multiple tabs) for local dev/demo

import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

export type EventName = 'state' | 'action' | 'hello';

export interface Transport {
  readonly kind: 'supabase' | 'local';
  send(event: EventName, payload: unknown): void;
  close(): void;
}

export interface TransportHandlers {
  onEvent(event: EventName, payload: unknown): void;
  onPresence(ids: string[]): void;
  onStatus(status: 'connecting' | 'connected' | 'disconnected'): void;
}

// The publishable key is meant to be public (it ships to every browser anyway), so the
// project defaults live here. Env vars override them; set NEXT_PUBLIC_SUPABASE_URL=off
// to force the offline demo mode.
const URL_RAW = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://fjashwighbbrzmzzzghz.supabase.co';
const URL = URL_RAW === 'off' ? '' : URL_RAW;
const KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  'sb_publishable_ChcQORdJed5xh5QW5XiIYA_xvXraTkG';

export const hasSupabase = Boolean(URL && KEY);

let client: SupabaseClient | null = null;
function supabase(): SupabaseClient {
  if (!client) {
    client = createClient(URL!, KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 20 } },
    });
  }
  return client;
}

const EVENTS: EventName[] = ['state', 'action', 'hello'];

export function connect(code: string, playerId: string, h: TransportHandlers): Transport {
  return hasSupabase ? connectSupabase(code, playerId, h) : connectLocal(code, playerId, h);
}

function connectSupabase(code: string, playerId: string, h: TransportHandlers): Transport {
  const sb = supabase();
  let channel: RealtimeChannel | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    if (closed) return;
    h.onStatus('connecting');
    const ch = sb.channel(`sipsy:${code}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: playerId } },
    });
    for (const ev of EVENTS) ch.on('broadcast', { event: ev }, (msg) => h.onEvent(ev, msg.payload));
    ch.on('presence', { event: 'sync' }, () => h.onPresence(Object.keys(ch.presenceState())));
    ch.subscribe(async (status) => {
      if (closed) return;
      if (status === 'SUBSCRIBED') {
        h.onStatus('connected');
        await ch.track({ at: Date.now() });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        h.onStatus('disconnected');
        // supabase-js retries errored joins itself; a hard CLOSED needs a fresh channel
        if (status === 'CLOSED') {
          clearTimeout(retry);
          retry = setTimeout(() => {
            if (closed) return;
            sb.removeChannel(ch);
            open();
          }, 2000);
        }
      }
    });
    channel = ch;
  };
  open();

  return {
    kind: 'supabase',
    send(event, payload) {
      channel?.send({ type: 'broadcast', event, payload });
    },
    close() {
      closed = true;
      clearTimeout(retry);
      if (channel) sb.removeChannel(channel);
    },
  };
}

function connectLocal(code: string, playerId: string, h: TransportHandlers): Transport {
  const bc = new BroadcastChannel(`sipsy:${code}`);
  const seen = new Map<string, number>();
  const emitPresence = () => {
    const now = Date.now();
    for (const [id, at] of seen) if (now - at > 6000) seen.delete(id);
    h.onPresence([playerId, ...[...seen.keys()].filter((id) => id !== playerId)]);
  };
  bc.onmessage = (e) => {
    const { event, payload, from } = e.data ?? {};
    if (event === 'ping') {
      const isNew = !seen.has(from);
      seen.set(from, Date.now());
      if (isNew) emitPresence();
      return;
    }
    if (event === 'bye') {
      seen.delete(from);
      emitPresence();
      return;
    }
    if (EVENTS.includes(event)) h.onEvent(event, payload);
  };
  const ping = () => bc.postMessage({ event: 'ping', from: playerId });
  const timer = setInterval(() => {
    ping();
    emitPresence();
  }, 2000);
  // Defer so the caller has the transport object before callbacks fire.
  setTimeout(() => {
    h.onStatus('connected');
    ping();
    emitPresence();
  }, 0);
  return {
    kind: 'local',
    send(event, payload) {
      bc.postMessage({ event, payload, from: playerId });
    },
    close() {
      clearInterval(timer);
      bc.postMessage({ event: 'bye', from: playerId });
      bc.close();
    },
  };
}
