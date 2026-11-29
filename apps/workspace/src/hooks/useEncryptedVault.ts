import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language, VaultProfile, WorkspaceTab } from '../types/privacy';
import { safeStorageGet, safeStorageSet } from '../lib/browserUtils';
import {
  formatLockoutDuration,
  getRemainingLockoutSeconds,
  loadLockoutState,
  resetPasscodeLockout,
} from '../lib/passcode';
import {
  changeAtomicVaultPassphrase,
  clearAllStoredVaults,
  inspectStoredVaultState,
  migrateLegacyPinVaultToV3,
  purgeLegacyPlaintextStorage,
  saveAtomicVaultV3,
  saveAtomicVaultV3WithKey,
  saveDisabledVaultV3,
  loadLegacyPlaintextProfiles,
  unlockAtomicVaultV3,
  V3_PBKDF2_ITERATIONS,
  type StoredVaultInspection,
  type VaultSessionKey,
} from '../lib/vaultCrypto';
import {
  parseAgentMarkdown,
  upsertVaultEntries,
  type VaultEntryUpdate,
} from '../lib/vaultParser';

const STORAGE_ACTIVE_PROFILE_KEY = 'privacyguard_active_profile_v1';
const PERSIST_DEBOUNCE_MS = 400;

function requestBrowserPersistentStorage(): void {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
    void navigator.storage.persist().catch(() => {
      // ignore unsupported or denied persistence prompts
    });
  }
}

const INITIAL_CLEAN_PROFILES: VaultProfile[] = [
  {
    id: 'profile-default',
    name: 'Mein Profil',
    isDemo: false,
    updatedAt: new Date().toISOString(),
    markdown: `# Mein Profil

## Identity [auto]
- Full Name:\x20
- Email:\x20
- City:\x20
- Preferred Language: Deutsch

## Contact & Household [ask]
- Street:\x20
- Postcode:\x20
- Phone:\x20
- Birthdate:\x20
- Employer:\x20
- Occupation:\x20

## Sensitive Secrets [never]
- IBAN:\x20
- Tax ID:\x20
- Monthly Net Income:\x20
- Health Notes:\x20
`,
  },
];

interface UseEncryptedVaultOptions {
  lang: Language;
  onProfileSwitched?: () => void;
  onSessionCleared?: () => void;
  onTelemetryEvent: (
    module: WorkspaceTab,
    args: {
      action: string;
      details: string;
      bytesSent: number;
      latencyMs: number;
      blockedCount: number;
    }
  ) => void;
}

export function useEncryptedVault({
  lang,
  onProfileSwitched,
  onSessionCleared,
  onTelemetryEvent,
}: UseEncryptedVaultOptions) {
  // Holds ONLY a non-extractable AES-256-GCM CryptoKey handle in volatile RAM while unlocked
  // (never stores the raw plaintext passphrase in JS heap memory after unlock).
  const sessionKeyRef = useRef<VaultSessionKey | null>(null);
  const skipNextPersistRef = useRef<boolean>(false);
  const persistTimerRef = useRef<number | null>(null);
  const pendingPersistRef = useRef<boolean>(false);
  const inFlightSave = useRef(Promise.resolve(true));

  const [profiles, setProfiles] = useState<VaultProfile[]>(() => {
    const migrated = loadLegacyPlaintextProfiles();
    return migrated ?? INITIAL_CLEAN_PROFILES;
  });
  const latestProfilesRef = useRef<VaultProfile[]>(profiles);
  latestProfilesRef.current = profiles;

  const [activeProfileId, setActiveProfileId] = useState<string>(() => {
    return safeStorageGet(STORAGE_ACTIVE_PROFILE_KEY) || INITIAL_CLEAN_PROFILES[0].id;
  });

  const [vaultState, setVaultState] = useState<StoredVaultInspection>(() =>
    inspectStoredVaultState()
  );
  const [isLocked, setIsLocked] = useState<boolean>(() => {
    const initial = inspectStoredVaultState();
    return (
      initial === 'v3_locked' ||
      initial === 'legacy_pin_v1' ||
      initial === 'v3_corrupt' ||
      initial === 'legacy_v2_orphaned'
    );
  });
  // Explicit write guard: NEVER overwrite a corrupt, orphaned, or locked stored vault automatically
  const [vaultWritable, setVaultWritable] = useState<boolean>(() => {
    const initial = inspectStoredVaultState();
    return initial === 'uninitialized' || initial === 'v3_disabled';
  });
  const [corruptError, setCorruptError] = useState<string | null>(() => {
    const initial = inspectStoredVaultState();
    if (initial === 'v3_corrupt') {
      return 'Stored encrypted vault is corrupt or malformed and was protected from overwriting.';
    }
    if (initial === 'legacy_v2_orphaned') {
      return 'An encrypted legacy vault exists without a matching unlock configuration and was protected from overwriting.';
    }
    return null;
  });
  const [storageError, setStorageError] = useState<string | null>(null);

  const formatStorageError = useCallback(
    (err: { error?: string; isQuotaExceeded?: boolean }) => {
      if (err.isQuotaExceeded) {
        return lang === 'de'
          ? 'Browser-Speicherlimit erreicht (QuotaExceededError). Der bisherige gültige Tresor bleibt unverändert erhalten.'
          : 'Browser storage quota exceeded. Your previous valid encrypted vault remains intact.';
      }
      return (
        err.error ||
        (lang === 'de'
          ? 'Verschlüsselter Tresor konnte nicht gespeichert werden.'
          : 'Failed to save encrypted vault.')
      );
    },
    [lang]
  );

  const persistNowWithKey = useCallback(
    async (profilesToSave: VaultProfile[], sessionKey: VaultSessionKey) => {
      pendingPersistRef.current = false;
      await inFlightSave.current;
      const res = await saveAtomicVaultV3WithKey(profilesToSave, sessionKey);
      if (!res.ok) {
        pendingPersistRef.current = true;
        setStorageError(formatStorageError(res));
      } else {
        setStorageError(null);
      }
      return res.ok;
    },
    [formatStorageError]
  );

  const flushPendingSave = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const key = sessionKeyRef.current;
    if (pendingPersistRef.current && key && vaultState === 'v3_locked' && !isLocked && vaultWritable) {
      inFlightSave.current = persistNowWithKey(latestProfilesRef.current, key);
    }
    return inFlightSave.current;
  }, [isLocked, persistNowWithKey, vaultState, vaultWritable]);

  // Debounced, sub-millisecond AES-256-GCM persistence using cached session CryptoKey
  useEffect(() => {
    const key = sessionKeyRef.current;
    if (vaultState === 'v3_locked' && !isLocked && vaultWritable && key) {
      if (skipNextPersistRef.current) {
        skipNextPersistRef.current = false;
        return;
      }
      pendingPersistRef.current = true;
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        const currentKey = sessionKeyRef.current;
        if (currentKey) {
          inFlightSave.current = persistNowWithKey(latestProfilesRef.current, currentKey);
        }
      }, PERSIST_DEBOUNCE_MS);
      return () => {
        if (persistTimerRef.current !== null) {
          window.clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
      };
    }
    if (vaultState === 'v3_disabled') {
      purgeLegacyPlaintextStorage();
    }
  }, [profiles, vaultState, isLocked, vaultWritable, persistNowWithKey]);

  // Flush debounced vault edits immediately if the user backgrounds the tab or leaves the page
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSave();
      }
    };
    const onPageHide = () => {
      flushPendingSave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushPendingSave]);

  useEffect(() => {
    safeStorageSet(STORAGE_ACTIVE_PROFILE_KEY, activeProfileId);
  }, [activeProfileId]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId]
  );

  const parsedVault = useMemo(
    () => parseAgentMarkdown(activeProfile.markdown),
    [activeProfile.markdown]
  );

  const handleSelectProfile = useCallback(
    (id: string) => {
      setActiveProfileId(id);
      onProfileSwitched?.();
    },
    [onProfileSwitched]
  );

  const handleUpdateMarkdown = useCallback(
    (markdown: string) => {
      onProfileSwitched?.();
      setProfiles((prev) =>
        prev.map((p) =>
          p.id === activeProfile.id
            ? { ...p, markdown, updatedAt: new Date().toISOString() }
            : p
        )
      );
    },
    [activeProfile.id, onProfileSwitched]
  );

  const handleWriteVaultEntries = useCallback(
    (entries: VaultEntryUpdate[]) => {
      const updated = upsertVaultEntries(activeProfile.markdown, entries);
      handleUpdateMarkdown(updated);
    },
    [activeProfile.markdown, handleUpdateMarkdown]
  );

  const handleCreateProfile = useCallback(
    (name: string) => {
      const newProfile: VaultProfile = {
        id: `custom-${Date.now()}`,
        name,
        isDemo: false,
        updatedAt: new Date().toISOString(),
        markdown: `# ${name}\n\n## Identity [auto]\n- Full Name: \n- Email: \n\n## Contact [ask]\n- Phone: \n- Street: \n\n## Sensitive Secrets [never]\n- IBAN: \n`,
      };
      setProfiles((prev) => [...prev, newProfile]);
      setActiveProfileId(newProfile.id);
      onProfileSwitched?.();
      onTelemetryEvent('vault', {
        action: 'Profile Created',
        details: name,
        bytesSent: 0,
        latencyMs: 1,
        blockedCount: 0,
      });
    },
    [onProfileSwitched, onTelemetryEvent]
  );

  const getActiveSessionKey = useCallback((): VaultSessionKey | null => {
    return sessionKeyRef.current;
  }, []);

  const handleCompletePasscodeSetup = useCallback(
    async (passphrase: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await saveAtomicVaultV3(latestProfilesRef.current, passphrase);
      if (!res.ok) {
        const msg = formatStorageError(res);
        setStorageError(msg);
        return { ok: false, error: msg };
      }
      if (!res.sessionKey) {
        const msg = formatStorageError({});
        setStorageError(msg);
        return { ok: false, error: msg };
      }
      sessionKeyRef.current = res.sessionKey;
      requestBrowserPersistentStorage();
      skipNextPersistRef.current = true;
      pendingPersistRef.current = false;
      setVaultState('v3_locked');
      setVaultWritable(true);
      setIsLocked(false);
      setCorruptError(null);
      setStorageError(null);
      onTelemetryEvent('help', {
        action: 'Vault Passphrase Enabled',
        details: 'Strong passphrase + atomic PBKDF2-SHA256 (310k) / AES-256-GCM vault created',
        bytesSent: 0,
        latencyMs: 1,
        blockedCount: 0,
      });
      return { ok: true };
    },
    [formatStorageError, onTelemetryEvent]
  );

  const handleSkipPasscodeSetup = useCallback(() => {
    const res = saveDisabledVaultV3();
    sessionKeyRef.current = null;
    pendingPersistRef.current = false;
    setVaultState('v3_disabled');
    setVaultWritable(true);
    setIsLocked(false);
    setCorruptError(null);
    if (!res.ok) {
      setStorageError(formatStorageError(res));
    } else {
      setStorageError(null);
    }
  }, [formatStorageError]);

  const handleVerifyUnlock = useCallback(
    async (passphrase: string): Promise<{ ok: boolean; corruptError?: string }> => {
      if (getRemainingLockoutSeconds(loadLockoutState()) > 0) return { ok: false };
      const res = await unlockAtomicVaultV3(passphrase);
      if (res.status === 'ok') {
        resetPasscodeLockout();
        sessionKeyRef.current = res.sessionKey;
        skipNextPersistRef.current = true;
        pendingPersistRef.current = false;
        setProfiles(res.profiles);
        setVaultState('v3_locked');
        setVaultWritable(true);
        setIsLocked(false);
        setCorruptError(null);
        setStorageError(null);
        onTelemetryEvent('help', {
          action: 'Vault Unlocked',
          details: 'Atomic AES-256-GCM vault verified & decrypted locally',
          bytesSent: 0,
          latencyMs: 1,
          blockedCount: 0,
        });
        return { ok: true };
      }
      if (res.status === 'disabled') {
        sessionKeyRef.current = null;
        setVaultState('v3_disabled');
        setVaultWritable(true);
        setIsLocked(false);
        setCorruptError(null);
        return { ok: true };
      }
      if (res.status === 'corrupt') {
        sessionKeyRef.current = null;
        setVaultState('v3_corrupt');
        setVaultWritable(false);
        setCorruptError(res.error);
        return { ok: false, corruptError: res.error };
      }
      if (res.status === 'missing') {
        sessionKeyRef.current = null;
        setVaultState('uninitialized');
        setVaultWritable(false);
        return {
          ok: false,
          corruptError:
            lang === 'de'
              ? 'Gespeicherter Tresor wurde nicht gefunden.'
              : 'Stored encrypted vault could not be found.',
        };
      }
      return { ok: false };
    },
    [lang, onTelemetryEvent]
  );

  const handleCompleteMigration = useCallback(
    async (
      legacyPin: string,
      newPassphrase: string
    ): Promise<{ ok: boolean; wrongPin?: boolean; error?: string }> => {
      if (getRemainingLockoutSeconds(loadLockoutState()) > 0) return { ok: false };
      const res = await migrateLegacyPinVaultToV3(
        legacyPin,
        newPassphrase,
        latestProfilesRef.current
      );
      if (res.ok) {
        resetPasscodeLockout();
        sessionKeyRef.current = res.sessionKey;
        skipNextPersistRef.current = true;
        pendingPersistRef.current = false;
        setProfiles(res.profiles);
        setVaultState('v3_locked');
        setVaultWritable(true);
        setIsLocked(false);
        setCorruptError(null);
        setStorageError(null);
        onTelemetryEvent('help', {
          action: 'Legacy Vault Migrated',
          details:
            'Migrated legacy 4-digit PIN vault losslessly to atomic v3 passphrase (fast SHA-256 hash removed)',
          bytesSent: 0,
          latencyMs: 1,
          blockedCount: 0,
        });
        return { ok: true };
      }
      if (res.reason === 'wrong_legacy_pin') {
        return { ok: false, wrongPin: true };
      }
      const msg = formatStorageError(res);
      setStorageError(msg);
      return { ok: false, error: msg };
    },
    [formatStorageError, onTelemetryEvent]
  );

  const handleLockoutTriggered = useCallback(
    (seconds: number, level: number) => {
      onTelemetryEvent('help', {
        action: 'Passphrase Time Lockout',
        details: `Level ${level} lockout active (${formatLockoutDuration(seconds)}) after repeated failed attempts`,
        bytesSent: 0,
        latencyMs: 1,
        blockedCount: 1,
      });
    },
    [onTelemetryEvent]
  );

  const handleUpdatePasscode = useCallback(
    async (
      currentSecret: string | null,
      newSecret: string
    ): Promise<{ ok: boolean; wrongCurrent?: boolean; error?: string }> => {
      if (vaultState === 'v3_locked') {
        if (!(await flushPendingSave())) return { ok: false, error: formatStorageError({}) };
        const res = await changeAtomicVaultPassphrase(
          currentSecret ?? '',
          newSecret,
          latestProfilesRef.current,
          V3_PBKDF2_ITERATIONS,
          sessionKeyRef.current?.storedEnvelope
        );
        if (!res.ok) {
          if (res.wrongCurrent) {
            return { ok: false, wrongCurrent: true };
          }
          const msg = formatStorageError(res);
          setStorageError(msg);
          return { ok: false, error: msg };
        }
        if (!res.sessionKey) {
          const msg = formatStorageError({});
          setStorageError(msg);
          return { ok: false, error: msg };
        }
        sessionKeyRef.current = res.sessionKey;
        skipNextPersistRef.current = true;
        pendingPersistRef.current = false;
        setVaultState('v3_locked');
        setVaultWritable(true);
        setStorageError(null);
        onTelemetryEvent('help', {
          action: 'Vault Passphrase Changed',
          details:
            'Atomically re-encrypted vault with new strong passphrase (PBKDF2 310k + AES-256-GCM)',
          bytesSent: 0,
          latencyMs: 1,
          blockedCount: 0,
        });
        return { ok: true };
      }

      const res = await saveAtomicVaultV3(latestProfilesRef.current, newSecret);
      if (!res.ok) {
        const msg = formatStorageError(res);
        setStorageError(msg);
        return { ok: false, error: msg };
      }
      if (!res.sessionKey) {
        const msg = formatStorageError({});
        setStorageError(msg);
        return { ok: false, error: msg };
      }
      sessionKeyRef.current = res.sessionKey;
      requestBrowserPersistentStorage();
      skipNextPersistRef.current = true;
      pendingPersistRef.current = false;
      setVaultState('v3_locked');
      setVaultWritable(true);
      setIsLocked(false);
      setStorageError(null);
      onTelemetryEvent('help', {
        action: 'Vault Passphrase Enabled',
        details: 'Strong passphrase & atomic AES-256-GCM vault storage activated',
        bytesSent: 0,
        latencyMs: 1,
        blockedCount: 0,
      });
      return { ok: true };
    },
    [flushPendingSave, formatStorageError, onTelemetryEvent, vaultState]
  );

  const handleDisablePasscode = useCallback(
    async (
      currentSecret: string
    ): Promise<{ ok: boolean; wrongCurrent?: boolean; error?: string }> => {
      const check = await unlockAtomicVaultV3(currentSecret);
      if (check.status === 'wrong_secret') {
        return { ok: false, wrongCurrent: true };
      }
      if (check.status !== 'ok') {
        return { ok: false, error: check.status === 'corrupt' ? check.error : 'Encrypted vault is unavailable.' };
      }

      await inFlightSave.current;
      const res = saveDisabledVaultV3(check.sessionKey.storedEnvelope);
      if (!res.ok) {
        const msg = formatStorageError(res);
        setStorageError(msg);
        return { ok: false, error: msg };
      }

      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingPersistRef.current = false;
      sessionKeyRef.current = null;
      setVaultState('v3_disabled');
      setVaultWritable(true);
      setIsLocked(false);
      setStorageError(null);
      onTelemetryEvent('help', {
        action: 'Vault Persistence Disabled',
        details: 'Passphrase disabled · encrypted localStorage cleared (RAM-only mode)',
        bytesSent: 0,
        latencyMs: 1,
        blockedCount: 0,
      });
      return { ok: true };
    },
    [formatStorageError, onTelemetryEvent]
  );

  const handleLockNow = useCallback(async () => {
    if (vaultState !== 'v3_locked') return;
    // Flush any pending debounced edits BEFORE clearing the in-memory session key
    if (!(await flushPendingSave())) return;
    sessionKeyRef.current = null;
    setProfiles(INITIAL_CLEAN_PROFILES);
    onSessionCleared?.();
    setIsLocked(true);
    onTelemetryEvent('help', {
      action: 'App Locked',
      details: 'Session locked manually & in-memory AES session key cleared',
      bytesSent: 0,
      latencyMs: 1,
      blockedCount: 0,
    });
  }, [flushPendingSave, onSessionCleared, onTelemetryEvent, vaultState]);

  const handleFactoryReset = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    pendingPersistRef.current = false;
    try {
      window.localStorage.removeItem(STORAGE_ACTIVE_PROFILE_KEY);
    } catch {
      // ignore storage restrictions
    }
    sessionKeyRef.current = null;
    clearAllStoredVaults();
    resetPasscodeLockout();
    setProfiles(INITIAL_CLEAN_PROFILES);
    setActiveProfileId(INITIAL_CLEAN_PROFILES[0].id);
    setVaultState('uninitialized');
    setVaultWritable(true);
    setCorruptError(null);
    setStorageError(null);
    setIsLocked(false);
    onSessionCleared?.();
  }, [onSessionCleared]);

  const passcodeEnabled = vaultState === 'v3_locked';
  const showLockScreen =
    vaultState === 'uninitialized' ||
    vaultState === 'legacy_pin_v1' ||
    vaultState === 'v3_corrupt' ||
    vaultState === 'legacy_v2_orphaned' ||
    (vaultState === 'v3_locked' && isLocked);

  return {
    profiles,
    activeProfile,
    parsedVault,
    vaultState,
    passcodeEnabled,
    showLockScreen,
    corruptError,
    storageError,
    flushPendingSave,
    dismissStorageError: () => setStorageError(null),
    handleSelectProfile,
    handleUpdateMarkdown,
    handleWriteVaultEntries,
    handleCreateProfile,
    getActiveSessionKey,
    handleCompletePasscodeSetup,
    handleSkipPasscodeSetup,
    handleVerifyUnlock,
    handleCompleteMigration,
    handleLockoutTriggered,
    handleUpdatePasscode,
    handleDisablePasscode,
    handleLockNow,
    handleFactoryReset,
  };
}
