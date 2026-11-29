import { safeStorageGet, safeStorageSet } from './browserUtils';

export const STORAGE_PASSCODE_KEY = 'privacyguard_passcode_v1';
export const STORAGE_LOCKOUT_KEY = 'privacyguard_passcode_lockout_v1';

export const MAX_ATTEMPTS_BEFORE_LOCKOUT = 5;
/** Escalating lockout durations in seconds: 30s -> 2m -> 5m -> 15m */
export const LOCKOUT_DURATIONS_SEC = [30, 120, 300, 900] as const;
export const MIN_PASSPHRASE_LENGTH = 10;

export interface PasscodeConfig {
  enabled: boolean;
  salt: string;
  hash: string;
  updatedAt: string;
}

export interface PasscodeLockoutState {
  failedAttempts: number;
  lockoutLevel: number;
  lockedUntil: number | null;
}

const DEFAULT_LOCKOUT_STATE: PasscodeLockoutState = {
  failedAttempts: 0,
  lockoutLevel: 0,
  lockedUntil: null,
};

/** Legacy 4-digit PIN validator (used only for migrating existing v1 PIN vaults). */
export function isValidPasscode(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

/**
 * Validates a strong vault passphrase for persistent encrypted storage:
 * at least 10 characters with >= 2 character classes, OR a multi-word passphrase >= 14 characters.
 */
export function isValidPassphrase(secret: string): boolean {
  if (secret.length < MIN_PASSPHRASE_LENGTH) return false;
  if (secret.length >= 14 && secret.trim().length >= 14) return true;
  let classes = 0;
  if (/[a-zäöüß]/.test(secret)) classes += 1;
  if (/[A-ZÄÖÜ]/.test(secret)) classes += 1;
  if (/\d/.test(secret)) classes += 1;
  if (/[^a-zA-ZäöüÄÖÜß\d]/.test(secret)) classes += 1;
  return classes >= 2;
}

export function evaluatePassphraseStrength(secret: string): 'weak' | 'fair' | 'strong' {
  if (!isValidPassphrase(secret)) return 'weak';
  let classes = 0;
  if (/[a-zäöüß]/.test(secret)) classes += 1;
  if (/[A-ZÄÖÜ]/.test(secret)) classes += 1;
  if (/\d/.test(secret)) classes += 1;
  if (/[^a-zA-ZäöüÄÖÜß\d]/.test(secret)) classes += 1;
  if (secret.length >= 16 || (secret.length >= 12 && classes >= 3)) return 'strong';
  return 'fair';
}

function generateSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fallbackHash(input: string): string {
  // Deterministic non-crypto fallback only when Web Crypto subtle is unavailable (e.g. non-localhost HTTP)
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb_${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function hashPasscode(pin: string, salt: string): Promise<string> {
  const payload = `privacyguard:v1:${salt}:${pin}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const encoded = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return fallbackHash(payload);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function createPasscodeConfig(pin: string): Promise<PasscodeConfig> {
  if (!isValidPasscode(pin)) {
    throw new Error('Passcode must be exactly 4 digits.');
  }
  const salt = generateSalt();
  const hash = await hashPasscode(pin, salt);
  return {
    enabled: true,
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
}

export function createDisabledPasscodeConfig(): PasscodeConfig {
  return {
    enabled: false,
    salt: '',
    hash: '',
    updatedAt: new Date().toISOString(),
  };
}

export async function verifyPasscode(pin: string, config: PasscodeConfig): Promise<boolean> {
  if (!config.enabled || !isValidPasscode(pin) || !config.salt || !config.hash) {
    return false;
  }
  const computed = await hashPasscode(pin, config.salt);
  return timingSafeEqual(computed, config.hash);
}

export function loadPasscodeConfig(): PasscodeConfig | null {
  const raw = safeStorageGet(STORAGE_PASSCODE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PasscodeConfig>;
    if (typeof parsed.enabled !== 'boolean') return null;
    if (parsed.enabled && (typeof parsed.salt !== 'string' || typeof parsed.hash !== 'string' || !parsed.salt || !parsed.hash)) {
      return null;
    }
    return {
      enabled: parsed.enabled,
      salt: parsed.salt ?? '',
      hash: parsed.hash ?? '',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function savePasscodeConfig(config: PasscodeConfig): void {
  safeStorageSet(STORAGE_PASSCODE_KEY, JSON.stringify(config));
}

export function clearPasscodeConfig(): void {
  try {
    window.localStorage.removeItem(STORAGE_PASSCODE_KEY);
  } catch {
    // ignore storage restrictions
  }
}

export function loadLockoutState(): PasscodeLockoutState {
  const raw = safeStorageGet(STORAGE_LOCKOUT_KEY);
  if (!raw) return { ...DEFAULT_LOCKOUT_STATE };
  try {
    const parsed = JSON.parse(raw) as Partial<PasscodeLockoutState>;
    const failedAttempts =
      typeof parsed.failedAttempts === 'number' && parsed.failedAttempts >= 0
        ? Math.floor(parsed.failedAttempts)
        : 0;
    const lockoutLevel =
      typeof parsed.lockoutLevel === 'number' && parsed.lockoutLevel >= 0
        ? Math.floor(parsed.lockoutLevel)
        : 0;
    const lockedUntil =
      typeof parsed.lockedUntil === 'number' && Number.isFinite(parsed.lockedUntil)
        ? parsed.lockedUntil
        : null;
    return { failedAttempts, lockoutLevel, lockedUntil };
  } catch {
    return { ...DEFAULT_LOCKOUT_STATE };
  }
}

export function saveLockoutState(state: PasscodeLockoutState): void {
  safeStorageSet(STORAGE_LOCKOUT_KEY, JSON.stringify(state));
}

export function getRemainingLockoutSeconds(
  state: PasscodeLockoutState,
  now = Date.now()
): number {
  if (!state.lockedUntil || state.lockedUntil <= now) return 0;
  return Math.ceil((state.lockedUntil - now) / 1000);
}

export function recordFailedPasscodeAttempt(now = Date.now()): {
  state: PasscodeLockoutState;
  lockedSeconds: number;
  remainingAttempts: number;
} {
  const current = loadLockoutState();
  const activeRemaining = getRemainingLockoutSeconds(current, now);
  if (activeRemaining > 0) {
    return { state: current, lockedSeconds: activeRemaining, remainingAttempts: 0 };
  }

  const nextFailed = current.failedAttempts + 1;
  if (nextFailed >= MAX_ATTEMPTS_BEFORE_LOCKOUT) {
    const durationIdx = Math.min(current.lockoutLevel, LOCKOUT_DURATIONS_SEC.length - 1);
    const lockedSeconds = LOCKOUT_DURATIONS_SEC[durationIdx];
    const nextState: PasscodeLockoutState = {
      failedAttempts: 0,
      lockoutLevel: current.lockoutLevel + 1,
      lockedUntil: now + lockedSeconds * 1000,
    };
    saveLockoutState(nextState);
    return { state: nextState, lockedSeconds, remainingAttempts: 0 };
  }

  const nextState: PasscodeLockoutState = {
    failedAttempts: nextFailed,
    lockoutLevel: current.lockoutLevel,
    lockedUntil: null,
  };
  saveLockoutState(nextState);
  return {
    state: nextState,
    lockedSeconds: 0,
    remainingAttempts: MAX_ATTEMPTS_BEFORE_LOCKOUT - nextFailed,
  };
}

export function resetPasscodeLockout(): PasscodeLockoutState {
  const clean = { ...DEFAULT_LOCKOUT_STATE };
  try {
    window.localStorage.removeItem(STORAGE_LOCKOUT_KEY);
  } catch {
    // ignore storage restrictions
  }
  return clean;
}

export function formatLockoutDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')} min`;
}
