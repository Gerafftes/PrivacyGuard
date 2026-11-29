import type { VaultProfile } from '../types/privacy';
import {
  safeStorageGet,
  safeStorageSetResult,
  type StorageWriteResult,
} from './browserUtils';
import {
  clearPasscodeConfig,
  isValidPassphrase,
  loadPasscodeConfig,
  verifyPasscode,
} from './passcode';

export const STORAGE_VAULT_V3_KEY = 'privacyguard_vault_v3';
export const STORAGE_LEGACY_ENCRYPTED_PROFILES_KEY = 'privacyguard_profiles_enc_v2';
export const LEGACY_PLAINTEXT_PROFILES_KEY = 'privacyguard_profiles_v1';
export const LEGACY_PLAINTEXT_AUDIT_KEY = 'privacyguard_audit_v1';

// OWASP 2023+ recommended PBKDF2-HMAC-SHA256 work factor for browser Web Crypto
export const V3_PBKDF2_ITERATIONS = 310_000;
const LEGACY_V2_PBKDF2_ITERATIONS = 120_000;
const V3_PAYLOAD_MAGIC = 'PG_VAULT_V3';

export interface AtomicVaultEnvelopeV3 {
  v: 3;
  enabled: boolean;
  authMode: 'passphrase';
  alg?: 'AES-GCM';
  kdf?: 'PBKDF2-SHA256';
  iterations?: number;
  salt?: string;
  iv?: string;
  ciphertext?: string;
  updatedAt: string;
}

interface LegacyEncryptedVaultEnvelopeV2 {
  v: 2;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export type StoredVaultInspection =
  | 'uninitialized'
  | 'v3_locked'
  | 'v3_disabled'
  | 'v3_corrupt'
  | 'legacy_pin_v1'
  | 'legacy_v2_orphaned';

export interface VaultSessionKey {
  /** Non-extractable AES-256-GCM key derived from passphrase; lives strictly in volatile RAM. */
  key: CryptoKey;
  saltBase64: string;
  iterations: number;
  storedEnvelope?: string | null;
}

export type VaultSaveResult = StorageWriteResult & {
  sessionKey?: VaultSessionKey;
};

export type VaultUnlockResult =
  | { status: 'ok'; profiles: VaultProfile[]; sessionKey: VaultSessionKey }
  | { status: 'missing' }
  | { status: 'disabled' }
  | { status: 'wrong_secret' }
  | { status: 'corrupt'; error: string };

export type VaultMigrationResult =
  | { ok: true; profiles: VaultProfile[]; sessionKey: VaultSessionKey }
  | {
      ok: false;
      reason: 'wrong_legacy_pin' | 'weak_passphrase' | 'legacy_corrupt' | 'storage_error' | 'crypto_unavailable';
      error: string;
      isQuotaExceeded?: boolean;
    };

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function isWebCryptoAvailable(): boolean {
  return (
    typeof crypto !== 'undefined' &&
    Boolean(crypto.subtle) &&
    typeof crypto.getRandomValues === 'function'
  );
}

async function deriveAesKey(
  secret: string,
  salt: Uint8Array,
  iterations: number,
  domainPrefix: string
): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${domainPrefix}:${secret}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function isValidProfileArray(raw: unknown): raw is VaultProfile[] {
  return (
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof (item as VaultProfile).id === 'string' &&
        typeof (item as VaultProfile).name === 'string' &&
        typeof (item as VaultProfile).markdown === 'string'
    )
  );
}

/**
 * Inspects persisted browser storage without modifying or overwriting anything.
 * Distinguishes uninitialized, v3 locked/disabled/corrupt, and legacy v1/v2 PIN vaults.
 */
export function inspectStoredVaultState(): StoredVaultInspection {
  const rawV3 = safeStorageGet(STORAGE_VAULT_V3_KEY);
  if (rawV3 !== null) {
    try {
      const parsed = JSON.parse(rawV3) as Partial<AtomicVaultEnvelopeV3>;
      if (parsed.v !== 3 || typeof parsed.enabled !== 'boolean') {
        return 'v3_corrupt';
      }
      if (!parsed.enabled) {
        return 'v3_disabled';
      }
      if (
        parsed.alg !== 'AES-GCM' ||
        typeof parsed.salt !== 'string' ||
        typeof parsed.iv !== 'string' ||
        typeof parsed.ciphertext !== 'string' ||
        !parsed.salt ||
        !parsed.iv ||
        !parsed.ciphertext
      ) {
        return 'v3_corrupt';
      }
      return 'v3_locked';
    } catch {
      return 'v3_corrupt';
    }
  }

  const legacyPin = loadPasscodeConfig();
  if (legacyPin?.enabled) {
    return 'legacy_pin_v1';
  }
  if (safeStorageGet(STORAGE_LEGACY_ENCRYPTED_PROFILES_KEY) !== null) {
    return 'legacy_v2_orphaned';
  }
  if (legacyPin && !legacyPin.enabled) {
    return 'v3_disabled';
  }
  return 'uninitialized';
}

/**
 * Fast atomic AES-256-GCM save using the already-derived in-memory session key.
 * Always generates a fresh random 96-bit IV per write so AES-GCM nonces never repeat,
 * while avoiding 310k PBKDF2 re-derivation on every keystroke.
 */
export async function saveAtomicVaultV3WithKey(
  profiles: VaultProfile[],
  sessionKey: VaultSessionKey
): Promise<StorageWriteResult> {
  if (!isWebCryptoAvailable()) {
    return {
      ok: false,
      error: 'Web Crypto API unavailable in this browser context.',
      isQuotaExceeded: false,
    };
  }

  try {
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);

    const payload = JSON.stringify({ magic: V3_PAYLOAD_MAGIC, profiles });
    const plaintext = new TextEncoder().encode(payload);
    const encryptedBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      sessionKey.key,
      plaintext
    );

    const envelope: AtomicVaultEnvelopeV3 = {
      v: 3,
      enabled: true,
      authMode: 'passphrase',
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations: sessionKey.iterations,
      salt: sessionKey.saltBase64,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
      updatedAt: new Date().toISOString(),
    };

    if (safeStorageGet(STORAGE_VAULT_V3_KEY) !== sessionKey.storedEnvelope) {
      return { ok: false, error: 'The saved vault changed. Reopen it before editing.', isQuotaExceeded: false };
    }
    const serialized = JSON.stringify(envelope);
    const writeRes = safeStorageSetResult(STORAGE_VAULT_V3_KEY, serialized);
    if (!writeRes.ok) {
      return writeRes;
    }

    sessionKey.storedEnvelope = serialized;
    purgeLegacyPlaintextStorage();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Vault encryption failed.',
      isQuotaExceeded: false,
    };
  }
}

/**
 * Atomically encrypts profiles + authentication envelope into a SINGLE localStorage write (v3).
 * No separate fast SHA-256 verifier is written; decryption IS verification.
 * Propagates storage errors (e.g. QuotaExceededError) so the previous readable vault stays intact.
 */
export async function saveAtomicVaultV3(
  profiles: VaultProfile[],
  passphrase: string,
  iterations = V3_PBKDF2_ITERATIONS,
  storedEnvelope = safeStorageGet(STORAGE_VAULT_V3_KEY)
): Promise<VaultSaveResult> {
  if (!isWebCryptoAvailable()) {
    return {
      ok: false,
      error: 'Web Crypto API unavailable in this browser context.',
      isQuotaExceeded: false,
    };
  }
  if (!isValidPassphrase(passphrase)) {
    return {
      ok: false,
      error: 'Passphrase does not meet minimum strength requirements.',
      isQuotaExceeded: false,
    };
  }

  try {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    const key = await deriveAesKey(passphrase, salt, iterations, 'privacyguard-vault-v3');
    const sessionKey: VaultSessionKey = {
      key,
      saltBase64: bytesToBase64(salt),
      iterations,
      storedEnvelope,
    };
    const writeRes = await saveAtomicVaultV3WithKey(profiles, sessionKey);
    if (!writeRes.ok) {
      return writeRes;
    }
    return { ok: true, sessionKey };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Vault encryption failed.',
      isQuotaExceeded: false,
    };
  }
}

/**
 * Atomically switches persistent vault storage to disabled (RAM-only mode).
 */
export function saveDisabledVaultV3(storedEnvelope = safeStorageGet(STORAGE_VAULT_V3_KEY)): StorageWriteResult {
  if (safeStorageGet(STORAGE_VAULT_V3_KEY) !== storedEnvelope) {
    return { ok: false, error: 'The saved vault changed. Reopen it before editing.', isQuotaExceeded: false };
  }
  const envelope: AtomicVaultEnvelopeV3 = {
    v: 3,
    enabled: false,
    authMode: 'passphrase',
    updatedAt: new Date().toISOString(),
  };
  const writeRes = safeStorageSetResult(STORAGE_VAULT_V3_KEY, JSON.stringify(envelope));
  if (writeRes.ok) {
    clearPasscodeConfig();
    try {
      window.localStorage.removeItem(STORAGE_LEGACY_ENCRYPTED_PROFILES_KEY);
    } catch {
      // ignore
    }
    purgeLegacyPlaintextStorage();
  }
  return writeRes;
}

/**
 * Decrypts and authenticates the v3 atomic vault using PBKDF2-SHA256 + AES-256-GCM.
 * Explicitly distinguishes missing, disabled, wrong passphrase, and corrupt storage.
 */
export async function unlockAtomicVaultV3(passphrase: string): Promise<VaultUnlockResult> {
  const raw = safeStorageGet(STORAGE_VAULT_V3_KEY);
  if (raw === null) return { status: 'missing' };

  let env: Partial<AtomicVaultEnvelopeV3>;
  try {
    env = JSON.parse(raw) as Partial<AtomicVaultEnvelopeV3>;
  } catch {
    return { status: 'corrupt', error: 'Stored encrypted vault JSON is malformed.' };
  }

  if (!env || env.v !== 3 || typeof env.enabled !== 'boolean') {
    return { status: 'corrupt', error: 'Unsupported or malformed vault envelope.' };
  }
  if (!env.enabled) {
    return { status: 'disabled' };
  }
  if (
    env.alg !== 'AES-GCM' ||
    typeof env.salt !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.ciphertext !== 'string' ||
    !env.salt ||
    !env.iv ||
    !env.ciphertext
  ) {
    return { status: 'corrupt', error: 'Encrypted vault envelope is missing cryptographic fields.' };
  }

  if (!isWebCryptoAvailable()) {
    return { status: 'corrupt', error: 'Web Crypto API unavailable.' };
  }

  let salt: Uint8Array;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    salt = base64ToBytes(env.salt);
    iv = base64ToBytes(env.iv);
    ciphertext = base64ToBytes(env.ciphertext);
  } catch {
    return { status: 'corrupt', error: 'Base64 encoding in vault envelope is corrupt.' };
  }

  const iterations =
    typeof env.iterations === 'number' && env.iterations >= 10_000
      ? env.iterations
      : V3_PBKDF2_ITERATIONS;

  let key: CryptoKey;
  let plainBuf: ArrayBuffer;
  try {
    key = await deriveAesKey(passphrase, salt, iterations, 'privacyguard-vault-v3');
    plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
  } catch {
    // AES-GCM authentication tag failure indicates wrong passphrase (or tampered ciphertext)
    return { status: 'wrong_secret' };
  }

  try {
    const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as {
      magic?: string;
      profiles?: unknown;
    };
    if (decoded.magic !== V3_PAYLOAD_MAGIC || !isValidProfileArray(decoded.profiles)) {
      return { status: 'corrupt', error: 'Decrypted vault payload failed structure check.' };
    }
    return {
      status: 'ok',
      profiles: decoded.profiles,
      sessionKey: {
        key,
        saltBase64: env.salt,
        iterations,
        storedEnvelope: raw,
      },
    };
  } catch {
    return { status: 'corrupt', error: 'Decrypted vault payload is not valid JSON.' };
  }
}

/**
 * Atomically rotates the passphrase of an existing v3 vault.
 * Verifies the current passphrase first, then writes the re-encrypted v3 blob in ONE atomic write.
 * If storage fails (e.g. QuotaExceededError), the old v3 vault remains completely untouched!
 */
export async function changeAtomicVaultPassphrase(
  currentPassphrase: string,
  newPassphrase: string,
  profiles: VaultProfile[],
  iterations = V3_PBKDF2_ITERATIONS,
  storedEnvelope = safeStorageGet(STORAGE_VAULT_V3_KEY)
): Promise<VaultSaveResult & { wrongCurrent?: boolean }> {
  const check = await unlockAtomicVaultV3(currentPassphrase);
  if (check.status === 'wrong_secret') {
    return {
      ok: false,
      wrongCurrent: true,
      error: 'Current passphrase is incorrect.',
      isQuotaExceeded: false,
    };
  }
  if (check.status === 'corrupt') {
    return {
      ok: false,
      error: check.error,
      isQuotaExceeded: false,
    };
  }

  if (check.status !== 'ok') {
    return { ok: false, error: 'Encrypted vault is unavailable.', isQuotaExceeded: false };
  }
  return saveAtomicVaultV3(profiles, newPassphrase, iterations, storedEnvelope);
}

export type LegacyVaultDecryptResult =
  | { status: 'ok'; profiles: VaultProfile[] }
  | { status: 'missing' }
  | { status: 'wrong_secret' }
  | { status: 'corrupt'; error: string };

/**
 * Decrypts legacy v2 AES-GCM vault (created with a 4-digit PIN) with explicit status discrimination.
 */
export async function loadLegacyEncryptedProfilesV2(pin: string): Promise<LegacyVaultDecryptResult> {
  const raw = safeStorageGet(STORAGE_LEGACY_ENCRYPTED_PROFILES_KEY);
  if (raw === null) return { status: 'missing' };

  if (!isWebCryptoAvailable()) {
    return { status: 'corrupt', error: 'Web Crypto API unavailable.' };
  }

  let env: Partial<LegacyEncryptedVaultEnvelopeV2>;
  try {
    env = JSON.parse(raw) as Partial<LegacyEncryptedVaultEnvelopeV2>;
  } catch {
    return { status: 'corrupt', error: 'Legacy v2 vault JSON is malformed.' };
  }

  if (
    env.v !== 2 ||
    env.alg !== 'AES-GCM' ||
    typeof env.salt !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.ciphertext !== 'string'
  ) {
    return { status: 'corrupt', error: 'Legacy v2 vault envelope is invalid.' };
  }

  try {
    const salt = base64ToBytes(env.salt);
    const iv = base64ToBytes(env.iv);
    const ciphertext = base64ToBytes(env.ciphertext);
    const iterations =
      typeof env.iterations === 'number' && env.iterations >= 10_000
        ? env.iterations
        : LEGACY_V2_PBKDF2_ITERATIONS;
    const key = await deriveAesKey(pin, salt, iterations, 'privacyguard-vault-v2');
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
    if (!isValidProfileArray(parsed)) {
      return { status: 'corrupt', error: 'Legacy v2 vault payload is invalid.' };
    }
    return { status: 'ok', profiles: parsed };
  } catch {
    return { status: 'wrong_secret' };
  }
}

/**
 * Lossless migration from legacy 4-digit PIN (v1 fast SHA-256 + v2 AES-GCM)
 * to atomic v3 strong passphrase (310k PBKDF2-SHA256 + AES-256-GCM, NO fast SHA-256 verifier).
 * On ANY failure (wrong PIN, QuotaExceededError, read-back mismatch), preserves legacy v1+v2 intact.
 */
export async function migrateLegacyPinVaultToV3(
  legacyPin: string,
  newPassphrase: string,
  fallbackProfiles: VaultProfile[],
  iterations = V3_PBKDF2_ITERATIONS
): Promise<VaultMigrationResult> {
  if (!isWebCryptoAvailable()) {
    return {
      ok: false,
      reason: 'crypto_unavailable',
      error: 'Web Crypto API unavailable.',
    };
  }
  if (!isValidPassphrase(newPassphrase)) {
    return {
      ok: false,
      reason: 'weak_passphrase',
      error: 'New passphrase must be at least 10 characters with mixed character types (or 14+ chars).',
    };
  }

  const legacyCfg = loadPasscodeConfig();
  if (!legacyCfg || !legacyCfg.enabled) {
    return {
      ok: false,
      reason: 'legacy_corrupt',
      error: 'No active legacy PIN configuration found.',
    };
  }

  const pinValid = await verifyPasscode(legacyPin, legacyCfg);
  if (!pinValid) {
    return {
      ok: false,
      reason: 'wrong_legacy_pin',
      error: 'Legacy 4-digit PIN is incorrect.',
    };
  }

  // Decrypt legacy v2 encrypted vault if present (never silently drop unreadable data!)
  const legacyV2 = await loadLegacyEncryptedProfilesV2(legacyPin);
  let profilesToMigrate: VaultProfile[];
  if (legacyV2.status === 'ok') {
    profilesToMigrate = legacyV2.profiles;
  } else if (legacyV2.status === 'missing') {
    profilesToMigrate = fallbackProfiles;
  } else {
    return {
      ok: false,
      reason: 'legacy_corrupt',
      error:
        legacyV2.status === 'corrupt'
          ? legacyV2.error
          : 'Legacy encrypted vault could not be decrypted with this PIN.',
    };
  }

  // Step 1: Write new atomic v3 vault BEFORE touching legacy entries
  const writeRes = await saveAtomicVaultV3(profilesToMigrate, newPassphrase, iterations);
  if (!writeRes.ok) {
    return {
      ok: false,
      reason: 'storage_error',
      error: writeRes.error,
      isQuotaExceeded: writeRes.isQuotaExceeded,
    };
  }

  // Step 2: Read-back verification of v3 before retiring legacy v1+v2
  const readBack = await unlockAtomicVaultV3(newPassphrase);
  if (readBack.status !== 'ok') {
    try {
      window.localStorage.removeItem(STORAGE_VAULT_V3_KEY);
    } catch {
      // ignore
    }
    return {
      ok: false,
      reason: 'storage_error',
      error: 'Post-migration read-back verification failed; legacy vault preserved.',
    };
  }

  // Step 3: Remove legacy fast SHA-256 verifier (v1) and legacy v2 blob only after verified v3 write
  clearPasscodeConfig();
  try {
    window.localStorage.removeItem(STORAGE_LEGACY_ENCRYPTED_PROFILES_KEY);
  } catch {
    // ignore
  }
  purgeLegacyPlaintextStorage();

  return { ok: true, profiles: readBack.profiles, sessionKey: readBack.sessionKey };
}

/**
 * Reads legacy plaintext profiles before migration. The successful save clears them.
 */
export function loadLegacyPlaintextProfiles(): VaultProfile[] | null {
  const raw = safeStorageGet(LEGACY_PLAINTEXT_PROFILES_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (isValidProfileArray(parsed)) {
      return parsed;
    }
  } catch {
    // ignore corrupt legacy storage
  }
  return null;
}

export function purgeLegacyPlaintextStorage(): void {
  try {
    window.localStorage.removeItem(LEGACY_PLAINTEXT_PROFILES_KEY);
    window.localStorage.removeItem(LEGACY_PLAINTEXT_AUDIT_KEY);
  } catch {
    // ignore storage restrictions
  }
}

export function clearAllStoredVaults(): void {
  try {
    window.localStorage.removeItem(STORAGE_VAULT_V3_KEY);
    window.localStorage.removeItem(STORAGE_LEGACY_ENCRYPTED_PROFILES_KEY);
  } catch {
    // ignore storage restrictions
  }
  clearPasscodeConfig();
  purgeLegacyPlaintextStorage();
}
