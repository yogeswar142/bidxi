import { AuthSessionResponse, AuthUserProfile } from '@ipl-mock-auction/shared';
import { buildApiUrl } from '../ws/roomClient';

const STORAGE_TOKEN_KEY = 'bidxi_session_token';
const STORAGE_EXPIRES_KEY = 'bidxi_session_expires_at';
const STORAGE_GUEST_KEY = 'bidxi_guest_credentials';
const STORAGE_SIGNED_OUT_KEY = 'bidxi_signed_out';

export interface StoredGuestCredentials {
  guestId: string;
  guestSecret: string;
  displayName?: string;
}

let memoryDiscordSessionToken: string | null = null;
let memoryDiscordExpiresAt = 0;

export function setDiscordSessionToken(token: string | null, expiresAt = 0) {
  memoryDiscordSessionToken = token;
  memoryDiscordExpiresAt = expiresAt;
}

export function getActiveSessionToken(): string | null {
  if (memoryDiscordSessionToken) {
    if (!memoryDiscordExpiresAt || Date.now() < memoryDiscordExpiresAt - 5000) {
      return memoryDiscordSessionToken;
    }
  }
  try {
    const token = localStorage.getItem(STORAGE_TOKEN_KEY);
    const expiresRaw = localStorage.getItem(STORAGE_EXPIRES_KEY);
    const expiresAt = expiresRaw ? Number(expiresRaw) : 0;
    if (!token || (expiresAt && Date.now() >= expiresAt - 5000)) {
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function storeSession(session: AuthSessionResponse): void {
  try {
    localStorage.setItem(STORAGE_TOKEN_KEY, session.token);
    localStorage.setItem(STORAGE_EXPIRES_KEY, String(session.expiresAt));
    localStorage.removeItem(STORAGE_SIGNED_OUT_KEY);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function clearStoredSession(markSignedOut = false): void {
  try {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_EXPIRES_KEY);
    if (markSignedOut) {
      localStorage.setItem(STORAGE_SIGNED_OUT_KEY, '1');
    } else {
      localStorage.removeItem(STORAGE_SIGNED_OUT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getStoredGuestCredentials(): StoredGuestCredentials | null {
  try {
    const raw = localStorage.getItem(STORAGE_GUEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.guestId === 'string' &&
      typeof parsed.guestSecret === 'string' &&
      parsed.guestId.startsWith('gst_') &&
      parsed.guestSecret.length >= 32
    ) {
      return parsed as StoredGuestCredentials;
    }
  } catch {
    // Ignore invalid JSON
  }
  return null;
}

export function clearStoredGuestCredentials(): void {
  try {
    localStorage.removeItem(STORAGE_GUEST_KEY);
  } catch {
    // Ignore
  }
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateDefaultGuestName(): string {
  const prefixes = ['Royal', 'Super', 'Titan', 'Knight', 'Rising', 'Challenger', 'Captains', 'Thunder'];
  const suffix = randomHex(2).toUpperCase();
  const idx = parseInt(suffix.slice(0, 2), 16) % prefixes.length;
  return `${prefixes[idx]}_${suffix}`;
}

function createFreshGuestCredentials(displayName?: string): StoredGuestCredentials {
  const creds: StoredGuestCredentials = {
    guestId: `gst_${randomHex(10)}`,
    guestSecret: randomHex(32),
    displayName: displayName?.trim() || generateDefaultGuestName(),
  };
  try {
    localStorage.setItem(STORAGE_GUEST_KEY, JSON.stringify(creds));
  } catch {
    // Ignore
  }
  return creds;
}

export async function authenticatedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getActiveSessionToken();
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(buildApiUrl(path), {
    ...init,
    headers,
  });
}

async function parseAuthResponse(res: Response): Promise<AuthSessionResponse> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || 'Authentication failed.');
    (err as any).code = data?.code;
    throw err;
  }
  return data as AuthSessionResponse;
}

export async function restoreWebsiteSession(): Promise<AuthSessionResponse | null> {
  let signedOut = false;
  try {
    signedOut = localStorage.getItem(STORAGE_SIGNED_OUT_KEY) === '1';
  } catch {
    signedOut = false;
  }
  if (signedOut) {
    return null;
  }

  const existingToken = getActiveSessionToken();
  if (existingToken) {
    try {
      const res = await fetch(buildApiUrl('/api/auth/refresh'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${existingToken}`,
        },
      });
      if (res.ok) {
        const refreshed = (await res.json()) as AuthSessionResponse;
        storeSession(refreshed);
        return refreshed;
      }
    } catch {
      // Network error -> avoid wiping guest credentials; fall through to retry if guest exists
    }
    clearStoredSession(false);
  }

  const guest = getStoredGuestCredentials();
  if (guest) {
    try {
      const res = await fetch(buildApiUrl('/api/auth/guest/session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestId: guest.guestId,
          guestSecret: guest.guestSecret,
        }),
      });
      if (res.ok) {
        const session = (await res.json()) as AuthSessionResponse;
        storeSession(session);
        return session;
      }
      const errData = await res.json().catch(() => ({}));
      if (res.status === 401 || errData?.code === 'GUEST_SECRET_INVALIDATED') {
        clearStoredGuestCredentials();
      }
    } catch {
      // Offline / unreachable backend
    }
  }

  return null;
}

export async function playAsGuest(displayName?: string, forceNew = false): Promise<AuthSessionResponse> {
  if (!forceNew) {
    const existing = getStoredGuestCredentials();
    if (existing) {
      const res = await fetch(buildApiUrl('/api/auth/guest/session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestId: existing.guestId,
          guestSecret: existing.guestSecret,
          displayName: displayName?.trim() || undefined,
        }),
      });
      if (res.ok) {
        const session = (await res.json()) as AuthSessionResponse;
        storeSession(session);
        if (displayName?.trim()) {
          try {
            localStorage.setItem(STORAGE_GUEST_KEY, JSON.stringify({ ...existing, displayName: session.user.displayName }));
          } catch {}
        }
        return session;
      }
      // If existing guest was upgraded or lost, clear stale guest creds and register fresh
      clearStoredGuestCredentials();
    }
  } else {
    clearStoredGuestCredentials();
  }

  const fresh = createFreshGuestCredentials(displayName);
  const res = await fetch(buildApiUrl('/api/auth/guest'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fresh),
  });
  const session = await parseAuthResponse(res);
  storeSession(session);
  return session;
}

export async function registerAccount(params: {
  username: string;
  password: string;
  displayName?: string;
}): Promise<AuthSessionResponse> {
  const res = await fetch(buildApiUrl('/api/auth/register'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const session = await parseAuthResponse(res);
  storeSession(session);
  return session;
}

export async function loginAccount(params: {
  username: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const res = await fetch(buildApiUrl('/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const session = await parseAuthResponse(res);
  storeSession(session);
  return session;
}

export async function upgradeGuestAccount(params: {
  username: string;
  password: string;
  displayName?: string;
}): Promise<AuthSessionResponse> {
  const res = await authenticatedFetch('/api/auth/upgrade', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const session = await parseAuthResponse(res);
  clearStoredGuestCredentials();
  storeSession(session);
  return session;
}

export async function updateDisplayName(displayName: string): Promise<AuthSessionResponse> {
  const res = await authenticatedFetch('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({ displayName }),
  });
  const session = await parseAuthResponse(res);
  storeSession(session);
  const guest = getStoredGuestCredentials();
  if (guest) {
    try {
      localStorage.setItem(STORAGE_GUEST_KEY, JSON.stringify({ ...guest, displayName: session.user.displayName }));
    } catch {}
  }
  return session;
}

export async function logoutWebsiteSession(): Promise<void> {
  const token = getActiveSessionToken();
  if (token) {
    try {
      await fetch(buildApiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // Best-effort server revocation
    }
  }
  clearStoredSession(true);
}

export function profileToAuthenticatedUser(profile: AuthUserProfile) {
  return {
    id: profile.userId,
    username: profile.username || profile.displayName,
    discriminator: '0000',
    avatar: profile.avatarUrl || null,
    global_name: profile.displayName,
    accountType: profile.type,
    handle: profile.username,
    guestExpiresAt: profile.guestExpiresAt ?? null,
  };
}
