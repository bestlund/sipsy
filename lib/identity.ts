'use client';

import { isGameState, type GameState } from './game';
import { hasSupabase } from './transport';

const PID = 'sipsy:pid';
const NAME = 'sipsy:name';
const stateKey = (code: string) => `sipsy:state:${code}`;
const STATE_TTL = 12 * 60 * 60 * 1000; // host snapshots older than 12 h are ignored

function store(): Storage | null {
  try {
    // In local demo mode (or with ?tab in the URL, for testing on one device)
    // every tab is its own player, so ids live per tab.
    if (new URLSearchParams(window.location.search).has('tab')) window.sessionStorage.setItem('sipsy:tab', '1');
    const perTab = !hasSupabase || window.sessionStorage.getItem('sipsy:tab') === '1';
    return perTab ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

function uuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

export function getPlayerId(): string {
  if (typeof window === 'undefined') return '';
  const s = store();
  let id = s?.getItem(PID);
  if (!id) {
    id = uuid();
    s?.setItem(PID, id);
  }
  return id;
}

export function getName(): string {
  if (typeof window === 'undefined') return '';
  return store()?.getItem(NAME) ?? '';
}

export function setName(name: string) {
  store()?.setItem(NAME, name);
}

export function loadHostState(code: string, me: string): GameState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = store()?.getItem(stateKey(code));
    if (!raw) return null;
    const { s, at } = JSON.parse(raw);
    if (!isGameState(s) || s.hostId !== me || Date.now() - at > STATE_TTL) return null;
    return s;
  } catch {
    return null;
  }
}

export function saveHostState(s: GameState | null, code = s?.code) {
  if (!code) return;
  try {
    if (s) store()?.setItem(stateKey(code), JSON.stringify({ s, at: Date.now() }));
    else store()?.removeItem(stateKey(code));
  } catch {
    /* storage full or disabled – the game still works, just no refresh recovery */
  }
}
