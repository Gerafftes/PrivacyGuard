export type PolicyLevel = 'auto' | 'ask' | 'never';

export type Language = 'de' | 'en';

export type WorkspaceTab =
  | 'overview'
  | 'vault'
  | 'forms'
  | 'redactor'
  | 'pdf'
  | 'chat'
  | 'proxy'
  | 'export'
  | 'help';

export interface VaultField {
  id: string;
  key: string;
  value: string;
  section: string;
  sectionPolicy: PolicyLevel;
  effectivePolicy: PolicyLevel;
  overridden: boolean;
  lineNumber: number;
}

export interface VaultSection {
  title: string;
  policy: PolicyLevel;
  lineNumber: number;
  fields: VaultField[];
  notes: string[];
}

export interface SecretWarning {
  id: string;
  lineNumber: number;
  fieldKey: string;
  reasonDe: string;
  reasonEn: string;
  detectedType: string;
  currentPolicy: PolicyLevel;
}

export interface ParsedVault {
  title: string;
  sections: VaultSection[];
  fields: VaultField[];
  warnings: SecretWarning[];
  counts: {
    auto: number;
    ask: number;
    never: number;
  };
}

export interface VaultProfile {
  id: string;
  name: string;
  isDemo?: boolean;
  markdown: string;
  updatedAt: string;
}

export type ConsentStatus = 'pending' | 'approved' | 'skipped';

export interface FormFillItem {
  id: string;
  targetField: string;
  proposedValue: string | null;
  sourceSection: string | null;
  sourceKey: string | null;
  policy: PolicyLevel | 'missing';
  approved: boolean;
  consentStatus?: ConsentStatus;
  unlockedNever?: boolean;
  confidenceNote?: string;
  ambiguousCandidates?: Array<{
    key: string;
    section: string;
    policy: PolicyLevel;
  }>;
}

export interface FormFillResponse {
  fills: FormFillItem[];
  injectionDetected: boolean;
  injectionEvidence?: string;
  suspiciousExcerpt?: string;
  blockedLeaksCount: number;
  latencyMs: number;
}

export type RedactionCategory =
  | 'NAME'
  | 'ADDRESS'
  | 'IBAN'
  | 'TAX_ID'
  | 'PHONE'
  | 'EMAIL'
  | 'SECRET'
  | 'IP_ADDR'
  | 'FOREIGN_PII'
  | 'CUSTOM';

export interface RedactionSpan {
  id: string;
  start: number;
  end: number;
  text: string;
  category: RedactionCategory;
  source: 'local_guard' | 'custom_word';
  locked?: boolean;
  active: boolean;
  placeholder: string;
  reason?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  usedFields?: string[];
  pendingAskFields?: string[];
  promptForConsent?: string;
  consentResolved?: 'allowed' | 'denied';
  injectionDetected?: boolean;
  injectionEvidence?: string;
  blockedLeaks?: number;
  latencyMs?: number;
  bytesSent?: number;
}

export interface ProxyMappingItem {
  placeholder: string;
  original: string;
  category: RedactionCategory;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  module: WorkspaceTab;
  action: string;
  details: string;
  bytesSent: number;
  latencyMs: number;
  blockedCount: number;
}

export interface TelemetryStats {
  cloudBytesSent: number;
  lastLatencyMs: number | null;
  blockedCount: number;
}

export interface AikidoChecklistState {
  chatAndVaultVerified: boolean;
  formApproveSkipVerified: boolean;
  redactionExactSpanVerified: boolean;
  aikidoLocalScanRun: boolean;
  llamaServerVerified: boolean;
  usedNoSnippetsFlag: boolean;
  sastStatus: 'pass' | 'findings' | 'not-run';
  secretsStatus: 'pass' | 'findings' | 'not-run';
  scaStatus: 'pass' | 'findings' | 'not-run';
  sanitizedFixCount: number;
  sanitizedNote: string;
}

export interface PdfNormalizedBox {
  /** Normalized 0..1 coordinates from top-left of the page */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfRedactionTarget {
  id: string;
  pageIndex: number;
  text: string;
  category: RedactionCategory;
  reason: string;
  active: boolean;
  boxes: PdfNormalizedBox[];
  geometryStatus?: 'exact' | 'expanded_full_block' | 'uncertain';
}

export type PdfVerificationStatus = 'verified' | 'unverified' | 'failed';

export interface PdfRedactionVerification {
  passed: boolean;
  verificationStatus: PdfVerificationStatus;
  verificationReasons: string[];
  pageCount: number;
  pagesWithoutTextLayer: number[];
  visualCoverageVerified: boolean;
  extractedCharCount: number;
  extractedTextPreview: string;
  remainingPiiMatches: string[];
  rawByteLeaks: string[];
  metadataClean: boolean;
  exportByteLength: number;
}

export interface AcroFormFieldItem {
  id: string;
  fieldName: string;
  fieldType: 'text' | 'checkbox' | 'dropdown' | 'radio' | 'other';
  currentValue: string;
  proposedValue: string | null;
  sourceSection: string | null;
  sourceKey: string | null;
  policy: PolicyLevel | 'missing';
  approved: boolean;
  consentStatus?: ConsentStatus;
}

export interface AcroFormVerification {
  passed: boolean;
  totalFields: number;
  filledFieldsCount: number;
  blockedNeverLeaks: string[];
  leakedSkippedValues: string[];
  rawByteNeverLeaks: string[];
  flattened: boolean;
  exportByteLength: number;
}
