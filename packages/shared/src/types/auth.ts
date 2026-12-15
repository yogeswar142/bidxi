export type UserAccountType = 'guest' | 'account' | 'discord';

export interface AuthUserProfile {
  userId: string;
  type: UserAccountType;
  username: string | null;
  displayName: string;
  avatarUrl?: string | null;
  guestExpiresAt?: string | null;
}

export interface AuthSessionResponse {
  token: string;
  expiresAt: number;
  user: AuthUserProfile;
}

export const AUTH_VALIDATION = {
  USERNAME_MIN_LENGTH: 3,
  USERNAME_MAX_LENGTH: 24,
  USERNAME_REGEX: /^[a-zA-Z0-9_]{3,24}$/,
  PASSWORD_MIN_LENGTH: 8,
  PASSWORD_MAX_LENGTH: 128,
  PASSWORD_MAX_BYTES: 72,
  DISPLAY_NAME_MIN_LENGTH: 2,
  DISPLAY_NAME_MAX_LENGTH: 32,
  GUEST_ID_REGEX: /^gst_[a-zA-Z0-9_-]{8,48}$/,
  GUEST_SECRET_MIN_LENGTH: 32,
  GUEST_SECRET_MAX_LENGTH: 128,
} as const;

export function validateUsernameInput(raw: unknown): { ok: true; username: string; usernameLower: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Username is required.' };
  }
  const trimmed = raw.trim();
  if (!AUTH_VALIDATION.USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: `Username must be ${AUTH_VALIDATION.USERNAME_MIN_LENGTH}–${AUTH_VALIDATION.USERNAME_MAX_LENGTH} characters using letters, numbers, or underscores only.`,
    };
  }
  return { ok: true, username: trimmed, usernameLower: trimmed.toLowerCase() };
}

export function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function validatePasswordInput(raw: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Password is required.' };
  }
  if (raw.length < AUTH_VALIDATION.PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      error: `Password must be at least ${AUTH_VALIDATION.PASSWORD_MIN_LENGTH} characters long.`,
    };
  }
  if (getUtf8ByteLength(raw) > AUTH_VALIDATION.PASSWORD_MAX_BYTES) {
    return {
      ok: false,
      error: `Password cannot exceed ${AUTH_VALIDATION.PASSWORD_MAX_BYTES} bytes.`,
    };
  }
  return { ok: true, password: raw };
}

export function validateDisplayNameInput(raw: unknown): { ok: true; displayName: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Display name is required.' };
  }
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (cleaned.length < AUTH_VALIDATION.DISPLAY_NAME_MIN_LENGTH || cleaned.length > AUTH_VALIDATION.DISPLAY_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Display name must be ${AUTH_VALIDATION.DISPLAY_NAME_MIN_LENGTH}–${AUTH_VALIDATION.DISPLAY_NAME_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, displayName: cleaned };
}
