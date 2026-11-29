import { downloadBinaryFile } from './browserUtils';
import { isValidPassphrase } from './passcode';
import {
  isWebCryptoAvailable,
  V3_PBKDF2_ITERATIONS,
  type VaultSessionKey,
} from './vaultCrypto';

export const PG_FILE_MAGIC = 'PG_FILE_V1';
export const MAX_ENCRYPT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file

export type EncryptedFileKind = 'vault' | 'document';

export interface EncryptedFileEnvelopeV1 {
  magic: typeof PG_FILE_MAGIC;
  v: 1;
  kind: EncryptedFileKind;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  /** AES-256-GCM encrypted JSON containing { filename, mimeType, createdAt, dataBase64 } */
  ciphertext: string;
}

export interface DecryptedFilePayload {
  filename: string;
  mimeType: string;
  kind: EncryptedFileKind;
  createdAt: string;
  bytes: Uint8Array;
}

export type FileDecryptResult =
  | { ok: true; file: DecryptedFilePayload }
  | { ok: false; reason: 'invalid_format' | 'wrong_secret' | 'corrupt' | 'crypto_unavailable'; error: string };

function bytesToBase64(bytes: Uint8Array): string {
  // Chunked conversion avoids call-stack overflow on multi-megabyte files
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + CHUNK))));
  }
  return btoa(parts.join(''));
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

/**
 * Derives an AES-256-GCM key using the SAME domain prefix (`privacyguard-vault-v3`) as the
 * atomic v3 Vault so a user's active VaultSessionKey can seamlessly encrypt/decrypt local
 * .pgvault / .pgenc files without storing the plaintext passphrase in RAM.
 */
async function deriveFileAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`privacyguard-vault-v3:${passphrase}`),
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

/**
 * Encrypts arbitrary file bytes (including original filename & MIME metadata) using an already-derived
 * non-extractable VaultSessionKey (< 1 ms, fresh random 96-bit IV per file).
 */
export async function encryptFileBytesWithSessionKey(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  sessionKey: VaultSessionKey,
  kind: EncryptedFileKind = 'document'
): Promise<Uint8Array> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API unavailable in this browser context.');
  }
  if (bytes.byteLength > MAX_ENCRYPT_FILE_BYTES) {
    throw new Error('File exceeds 25 MB encryption limit.');
  }

  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const innerPayload = JSON.stringify({
    filename,
    mimeType: mimeType || 'application/octet-stream',
    createdAt: new Date().toISOString(),
    dataBase64: bytesToBase64(bytes),
  });

  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    sessionKey.key,
    new TextEncoder().encode(innerPayload)
  );

  const envelope: EncryptedFileEnvelopeV1 = {
    magic: PG_FILE_MAGIC,
    v: 1,
    kind,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: sessionKey.iterations,
    salt: sessionKey.saltBase64,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
  };

  return new TextEncoder().encode(JSON.stringify(envelope));
}

/**
 * Encrypts arbitrary file bytes with a strong passphrase (PBKDF2-HMAC-SHA256 310k + AES-256-GCM).
 * Both the file content AND the original filename/MIME type are encrypted inside the ciphertext.
 */
export async function encryptFileBytesWithPassphrase(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  passphrase: string,
  kind: EncryptedFileKind = 'document',
  iterations = V3_PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API unavailable in this browser context.');
  }
  if (!isValidPassphrase(passphrase)) {
    throw new Error(
      'Passphrase must be at least 10 characters with 2 character types (or 14+ characters).'
    );
  }
  if (bytes.byteLength > MAX_ENCRYPT_FILE_BYTES) {
    throw new Error('File exceeds 25 MB encryption limit.');
  }

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await deriveFileAesKey(passphrase, salt, iterations);

  return encryptFileBytesWithSessionKey(
    bytes,
    filename,
    mimeType,
    {
      key,
      saltBase64: bytesToBase64(salt),
      iterations,
    },
    kind
  );
}

/** Checks whether raw bytes represent a PrivacyGuard encrypted file (.pgenc / .pgvault). */
export function isEncryptedPrivacyGuardBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 20) return false;
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 128)).trimStart();
  return head.startsWith('{') && head.includes(`"${PG_FILE_MAGIC}"`);
}

function parseEnvelope(bytes: Uint8Array): EncryptedFileEnvelopeV1 | null {
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as Partial<EncryptedFileEnvelopeV1>;
    if (
      parsed.magic !== PG_FILE_MAGIC ||
      parsed.v !== 1 ||
      parsed.alg !== 'AES-GCM' ||
      typeof parsed.salt !== 'string' ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.ciphertext !== 'string' ||
      !parsed.salt ||
      !parsed.iv ||
      !parsed.ciphertext
    ) {
      return null;
    }
    return parsed as EncryptedFileEnvelopeV1;
  } catch {
    return null;
  }
}

async function decryptEnvelopeWithKey(
  env: EncryptedFileEnvelopeV1,
  key: CryptoKey
): Promise<FileDecryptResult> {
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    iv = base64ToBytes(env.iv);
    ciphertext = base64ToBytes(env.ciphertext);
  } catch {
    return { ok: false, reason: 'corrupt', error: 'Encrypted file encoding is corrupt.' };
  }

  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
  } catch {
    return { ok: false, reason: 'wrong_secret', error: 'Passphrase is incorrect for this encrypted file.' };
  }

  try {
    const inner = JSON.parse(new TextDecoder('utf-8').decode(plainBuf)) as {
      filename?: string;
      mimeType?: string;
      createdAt?: string;
      dataBase64?: string;
    };
    if (typeof inner.dataBase64 !== 'string' || typeof inner.filename !== 'string') {
      return { ok: false, reason: 'corrupt', error: 'Decrypted file payload is malformed.' };
    }
    return {
      ok: true,
      file: {
        filename: inner.filename,
        mimeType: inner.mimeType || 'application/octet-stream',
        kind: env.kind === 'vault' ? 'vault' : 'document',
        createdAt: inner.createdAt || '',
        bytes: base64ToBytes(inner.dataBase64),
      },
    };
  } catch {
    return { ok: false, reason: 'corrupt', error: 'Decrypted file metadata is invalid JSON.' };
  }
}

/**
 * Decrypts a .pgenc / .pgvault file using either an explicit passphrase or an already-derived
 * VaultSessionKey (if the salt matches!).
 */
export async function decryptFileBytes(
  encryptedBytes: Uint8Array,
  options: { passphrase?: string; sessionKey?: VaultSessionKey | null }
): Promise<FileDecryptResult> {
  if (!isWebCryptoAvailable()) {
    return { ok: false, reason: 'crypto_unavailable', error: 'Web Crypto API unavailable.' };
  }

  const env = parseEnvelope(encryptedBytes);
  if (!env) {
    return { ok: false, reason: 'invalid_format', error: 'Not a valid PrivacyGuard encrypted file.' };
  }

  // Fast path: if encrypted with the currently unlocked VaultSessionKey (matching salt), decrypt in <1 ms
  if (options.sessionKey && options.sessionKey.saltBase64 === env.salt) {
    const fast = await decryptEnvelopeWithKey(env, options.sessionKey.key);
    if (fast.ok || !options.passphrase) {
      return fast;
    }
  }

  if (!options.passphrase) {
    return {
      ok: false,
      reason: 'wrong_secret',
      error: 'Passphrase required to decrypt this file.',
    };
  }

  let salt: Uint8Array;
  try {
    salt = base64ToBytes(env.salt);
  } catch {
    return { ok: false, reason: 'corrupt', error: 'Encrypted file salt is corrupt.' };
  }
  const iterations =
    typeof env.iterations === 'number' && env.iterations >= 10_000
      ? env.iterations
      : V3_PBKDF2_ITERATIONS;

  const key = await deriveFileAesKey(options.passphrase, salt, iterations);
  return decryptEnvelopeWithKey(env, key);
}

/**
 * Saves an encrypted file directly into a user-chosen normal local folder using the File System Access API
 * when supported (Chrome/Edge Desktop), falling back seamlessly to standard browser download everywhere else.
 */
export async function saveEncryptedFileToNormalFolder(
  encryptedBytes: Uint8Array,
  suggestedFilename: string
): Promise<'picker' | 'download' | 'cancelled'> {
  const win = typeof window !== 'undefined'
    ? (window as unknown as {
        showSaveFilePicker?: (opts: {
          suggestedName: string;
          types?: Array<{ description: string; accept: Record<string, string[]> }>;
        }) => Promise<{
          createWritable: () => Promise<{
            write: (data: BlobPart) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      })
    : null;

  if (win && typeof win.showSaveFilePicker === 'function') {
    try {
      const ext = suggestedFilename.endsWith('.pgvault') ? '.pgvault' : '.pgenc';
      const handle = await win.showSaveFilePicker({
        suggestedName: suggestedFilename,
        types: [
          {
            description: 'PrivacyGuard Encrypted File (AES-256-GCM)',
            accept: { 'application/octet-stream': [ext] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(toArrayBuffer(encryptedBytes));
      await writable.close();
      return 'picker';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to standard download if picker fails
    }
  }

  downloadBinaryFile(encryptedBytes, suggestedFilename, 'application/octet-stream');
  return 'download';
}

export function isFolderEncryptionSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

interface FsFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: BlobPart) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface FsDirectoryHandle {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FsFileHandle | FsDirectoryHandle>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FsFileHandle>;
  removeEntry: (name: string) => Promise<void>;
}

/**
 * Encrypts all eligible files inside a user-chosen normal local folder directly in place!
 * Writes <filename>.pgenc, verifies AES-GCM read-back before optionally removing the plaintext file.
 */
export async function encryptNormalFolderInPlace(options: {
  passphrase?: string;
  sessionKey?: VaultSessionKey | null;
  removePlaintextAfterVerify: boolean;
}): Promise<{
  folderName: string;
  encryptedCount: number;
  skippedCount: number;
  errors: string[];
}> {
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error('Directory access API is not supported in this browser.');
  }

  const dir = await win.showDirectoryPicker({ mode: 'readwrite' });
  let encryptedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for await (const entry of dir.values()) {
    if (entry.kind !== 'file') continue;
    const lower = entry.name.toLowerCase();
    // Skip already encrypted files and hidden OS/system files
    if (lower.endsWith('.pgenc') || lower.endsWith('.pgvault') || entry.name.startsWith('.')) {
      skippedCount += 1;
      continue;
    }

    try {
      const file = await entry.getFile();
      if (file.size === 0 || file.size > MAX_ENCRYPT_FILE_BYTES) {
        skippedCount += 1;
        continue;
      }
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      if (isEncryptedPrivacyGuardBytes(rawBytes)) {
        skippedCount += 1;
        continue;
      }

      const encrypted = options.sessionKey
        ? await encryptFileBytesWithSessionKey(
            rawBytes,
            file.name,
            file.type || 'application/octet-stream',
            options.sessionKey,
            'document'
          )
        : await encryptFileBytesWithPassphrase(
            rawBytes,
            file.name,
            file.type || 'application/octet-stream',
            options.passphrase ?? '',
            'document'
          );

      const targetName = `${entry.name}.pgenc`;
      const outHandle = await dir.getFileHandle(targetName, { create: true });
      const writable = await outHandle.createWritable();
      await writable.write(toArrayBuffer(encrypted));
      await writable.close();

      // Mandatory read-back verification BEFORE ever touching the original plaintext file!
      if (options.removePlaintextAfterVerify) {
        const writtenFile = await outHandle.getFile();
        const writtenBytes = new Uint8Array(await writtenFile.arrayBuffer());
        const verify = await decryptFileBytes(writtenBytes, {
          passphrase: options.passphrase,
          sessionKey: options.sessionKey,
        });
        if (!verify.ok || verify.file.bytes.byteLength !== rawBytes.byteLength) {
          errors.push(`${entry.name}: verification failed, plaintext preserved.`);
          continue;
        }
        await dir.removeEntry(entry.name);
      }

      encryptedCount += 1;
    } catch (err) {
      errors.push(`${entry.name}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return { folderName: dir.name, encryptedCount, skippedCount, errors };
}

/**
 * Decrypts all .pgenc / .pgvault files inside a user-chosen normal local folder back to their original files.
 */
export async function decryptNormalFolderInPlace(options: {
  passphrase?: string;
  sessionKey?: VaultSessionKey | null;
  removeEncryptedAfterDecrypt: boolean;
}): Promise<{
  folderName: string;
  decryptedCount: number;
  skippedCount: number;
  errors: string[];
}> {
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error('Directory access API is not supported in this browser.');
  }

  const dir = await win.showDirectoryPicker({ mode: 'readwrite' });
  let decryptedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for await (const entry of dir.values()) {
    if (entry.kind !== 'file') continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.pgenc') && !lower.endsWith('.pgvault')) {
      skippedCount += 1;
      continue;
    }

    try {
      const file = await entry.getFile();
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      const res = await decryptFileBytes(rawBytes, {
        passphrase: options.passphrase,
        sessionKey: options.sessionKey,
      });
      if (!res.ok) {
        errors.push(`${entry.name}: ${res.error}`);
        continue;
      }

      // Sanitize filename (strip any path separators so files only write inside chosen folder)
      const safeName = res.file.filename.replace(/[\\/:"*?<>|\0]+/g, '_').trim() || entry.name.replace(/\.(?:pgenc|pgvault)$/i, '');
      const outHandle = await dir.getFileHandle(safeName, { create: true });
      const writable = await outHandle.createWritable();
      await writable.write(toArrayBuffer(res.file.bytes));
      await writable.close();

      if (options.removeEncryptedAfterDecrypt && safeName !== entry.name) {
        await dir.removeEntry(entry.name);
      }
      decryptedCount += 1;
    } catch (err) {
      errors.push(`${entry.name}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return { folderName: dir.name, decryptedCount, skippedCount, errors };
}
