import type { ParsedVault, PolicyLevel, SecretWarning, VaultField, VaultSection } from '../types/privacy';

const SECTION_HEADER_RE = /^##\s+(.+?)(?:\s+\[(auto|ask|never)\])?\s*$/i;
const TITLE_RE = /^#\s+(.+)$/;
const FIELD_RE = /^[-*]\s+([^:\[\]]+?)(?:\s+\[(auto|ask|never)\])?\s*:\s*(.*)$/;

// Patterns that indicate sensitive values requiring [never] protection
const SECRET_DETECTORS: Array<{
  type: string;
  regex: RegExp;
  keyHint?: RegExp;
  reasonDe: string;
  reasonEn: string;
}> = [
  {
    type: 'IBAN',
    regex: /\b[A-Za-z]{2}\d{2}(?:[ \t](?:(?=[A-Za-z0-9]{1,4}\b)(?:[A-Za-z0-9]*\d[A-Za-z0-9]*|[A-Z]{4}))){2,7}\b|\b[A-Za-z]{2}\d{2}[A-Za-z0-9]{10,30}\b/,
    keyHint: /\b(?:iban|kontonummer|bankverbindung|bank\s*account)\b/i,
    reasonDe: 'IBAN / Bankverbindung sollte mit [never] („Nie teilen“) geschützt sein.',
    reasonEn: 'IBAN / bank details should be guarded with [never] ("Never share").',
  },
  {
    type: 'TAX_ID',
    regex: /\b\d{2}\s?\d{3}\s?\d{3}\s?\d{3}\b/,
    keyHint: /\b(?:tax\s*id|steuer-?id|tin)\b/i,
    reasonDe: 'Steuer-ID erkannt — sollte als [never] („Nie teilen“) markiert sein.',
    reasonEn: 'Tax ID detected — should be tagged as [never] ("Never share").',
  },
  {
    type: 'API_KEY',
    regex: /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/,
    keyHint: /\b(?:api[-_\s]?key|access[-_\s]?token|token|secret|password|passwort)\b/i,
    reasonDe: 'API-Key oder Secret-Token ohne [never]-Schutz erkannt.',
    reasonEn: 'API key or secret token detected without [never] protection.',
  },
  {
    type: 'CREDIT_CARD',
    regex: /\b(?:\d{4}[-\s]?){3}\d{4}\b/,
    keyHint: /\b(?:credit\s*card|kreditkarte|visa|mastercard)\b/i,
    reasonDe: 'Kreditkartennummer sollte mit [never] („Nie teilen“) gesperrt sein.',
    reasonEn: 'Credit card number should be locked with [never] ("Never share").',
  },
  {
    type: 'FINANCIAL_OR_HEALTH',
    regex: /(?:€|\bEUR\b|\bUSD\b|allerg|asthma|diagnos|krank|gehalt|einkommen|salary|income)/i,
    keyHint: /\b(?:income|gehalt|einkommen|salary|health|gesundheit|medical)\b/i,
    reasonDe: 'Einkommens- oder Gesundheitsdaten sollten mit [never] geschützt werden.',
    reasonEn: 'Income or health notes should be guarded with [never].',
  },
];

export function parseAgentMarkdown(markdown: string): ParsedVault {
  const lines = markdown.split(/\r?\n/);
  let title = 'Personal Agent Profile';
  const sections: VaultSection[] = [];
  const allFields: VaultField[] = [];
  const warnings: SecretWarning[] = [];

  let currentSection: VaultSection | null = null;

  lines.forEach((rawLine, idx) => {
    const lineNumber = idx + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    const titleMatch = trimmed.match(TITLE_RE);
    if (titleMatch && lineNumber <= 5 && !currentSection) {
      title = titleMatch[1].trim();
      return;
    }

    const secMatch = trimmed.match(SECTION_HEADER_RE);
    if (secMatch) {
      const secTitle = secMatch[1].trim();
      const secPolicy = (secMatch[2]?.toLowerCase() as PolicyLevel | undefined) ?? 'ask';
      currentSection = {
        title: secTitle,
        policy: secPolicy,
        lineNumber,
        fields: [],
        notes: [],
      };
      sections.push(currentSection);
      return;
    }

    if (!currentSection) {
      currentSection = {
        title: 'General Context',
        policy: 'ask',
        lineNumber,
        fields: [],
        notes: [],
      };
      sections.push(currentSection);
    }

    const fieldMatch = trimmed.match(FIELD_RE);
    if (fieldMatch) {
      const key = fieldMatch[1].trim();
      const fieldOverride = fieldMatch[2]?.toLowerCase() as PolicyLevel | undefined;
      const value = fieldMatch[3].trim();
      const declaredPolicy = currentSection.policy === 'never' ? 'never' : fieldOverride ?? currentSection.policy;
      const detected = value.length > 0
        ? SECRET_DETECTORS.filter((detector) => detector.regex.test(value) || detector.keyHint?.test(key))
        : [];
      const effectivePolicy: PolicyLevel = detected.some((detector) => detector.type !== 'FINANCIAL_OR_HEALTH')
        ? 'never'
        : declaredPolicy;

      const field: VaultField = {
        id: `fld-${lineNumber}-${key.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        key,
        value,
        section: currentSection.title,
        sectionPolicy: currentSection.policy,
        effectivePolicy,
        overridden: Boolean(fieldOverride && fieldOverride !== currentSection.policy),
        lineNumber,
      };

      currentSection.fields.push(field);
      allFields.push(field);

      const warning = detected[0];
      if (declaredPolicy !== 'never' && warning) {
        warnings.push({
          id: `warn-${lineNumber}-${warning.type}`,
          lineNumber,
          fieldKey: key,
          detectedType: warning.type,
          currentPolicy: declaredPolicy,
          reasonDe: warning.reasonDe,
          reasonEn: warning.reasonEn,
        });
      }
      return;
    }

    // Freeform bio / notes line inside a section
    const cleanNote = trimmed.replace(/^[-*]\s+/, '');
    currentSection.notes.push(cleanNote);
  });

  const counts = { auto: 0, ask: 0, never: 0 };
  for (const field of allFields) {
    counts[field.effectivePolicy] += 1;
  }

  return {
    title,
    sections,
    fields: allFields,
    warnings,
    counts,
  };
}

export function applyNeverOverrideToLine(markdown: string, lineNumber: number): string {
  const lines = markdown.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return markdown;

  const line = lines[idx];
  const match = line.match(/^(\s*[-*]\s+[^:\[\]]+?)(?:\s+\[(auto|ask|never)\])?(\s*:\s*.*)$/i);
  if (!match) return markdown;

  lines[idx] = `${match[1].trimEnd()} [never]${match[3]}`;
  return lines.join('\n');
}

export function updateFieldAtLine(
  markdown: string,
  lineNumber: number,
  updates: {
    key?: string;
    value?: string;
    policy?: PolicyLevel;
    sectionPolicy: PolicyLevel;
  }
): string {
  const lines = markdown.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return markdown;

  const trimmed = lines[idx].trim();
  const match = trimmed.match(FIELD_RE);
  if (!match) return markdown;

  const currentKey = match[1].trim();
  const currentOverride = match[2]?.toLowerCase() as PolicyLevel | undefined;
  const currentValue = match[3].trim();

  const nextKey = (updates.key ?? currentKey).replace(/[:\[\]]/g, '').trim() || currentKey;
  const nextValue = updates.value !== undefined ? updates.value.replace(/\r?\n/g, ' ') : currentValue;
  const nextPolicy = updates.policy ?? currentOverride ?? updates.sectionPolicy;
  const tag = nextPolicy !== updates.sectionPolicy ? ` [${nextPolicy}]` : '';

  lines[idx] = `- ${nextKey}${tag}: ${nextValue}`;
  return lines.join('\n');
}

export function updateSectionPolicyAtLine(
  markdown: string,
  lineNumber: number,
  newPolicy: PolicyLevel
): string {
  const lines = markdown.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return markdown;

  const secMatch = lines[idx].trim().match(SECTION_HEADER_RE);
  if (!secMatch) return markdown;

  lines[idx] = `## ${secMatch[1].trim()} [${newPolicy}]`;
  return lines.join('\n');
}

export function deleteFieldAtLine(markdown: string, lineNumber: number): string {
  const lines = markdown.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return markdown;
  lines.splice(idx, 1);
  return lines.join('\n');
}

export function addFieldToSection(
  markdown: string,
  sectionTitle: string,
  sectionPolicy: PolicyLevel,
  key: string,
  value: string,
  fieldPolicy: PolicyLevel
): string {
  const cleanKey = key.replace(/[:\[\]]/g, '').trim();
  if (!cleanKey) return markdown;

  const lines = markdown.split(/\r?\n/);
  let secStart = -1;
  let secEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].trim().match(SECTION_HEADER_RE);
    if (m) {
      if (secStart !== -1) {
        secEnd = i;
        break;
      }
      if (m[1].trim().toLowerCase() === sectionTitle.toLowerCase()) {
        secStart = i;
      }
    }
  }

  const tag = fieldPolicy !== sectionPolicy ? ` [${fieldPolicy}]` : '';
  const cleanValue = value.replace(/\r?\n/g, ' ').trim();
  const newLine = `- ${cleanKey}${tag}: ${cleanValue}`;

  if (secStart === -1) {
    if (lines.length > 0 && lines[lines.length - 1].trim() !== '') {
      lines.push('');
    }
    lines.push(`## ${sectionTitle} [${sectionPolicy}]`);
    lines.push(newLine);
    return lines.join('\n');
  }

  let insertAt = secStart + 1;
  for (let i = secEnd - 1; i > secStart; i--) {
    if (lines[i].trim() !== '') {
      insertAt = i + 1;
      break;
    }
  }
  lines.splice(insertAt, 0, newLine);
  return lines.join('\n');
}

export interface VaultEntryUpdate {
  sectionTitle: string;
  sectionPolicy: PolicyLevel;
  key: string;
  value: string;
  fieldPolicy?: PolicyLevel;
}

export function upsertVaultEntries(
  markdown: string,
  entries: VaultEntryUpdate[]
): string {
  const lines = markdown.split(/\r?\n/);

  for (const entry of entries) {
    const cleanKey = entry.key.replace(/[:\[\]\r\n]/g, '').trim();
    const cleanVal = entry.value.replace(/\r?\n/g, ' ').trim();
    if (!cleanKey || !cleanVal) continue;

    // Locate target section header (case-insensitive match on title)
    let secStart = -1;
    let secEnd = lines.length;
    let matchedSectionPolicy: PolicyLevel = entry.sectionPolicy;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].trim().match(SECTION_HEADER_RE);
      if (m) {
        if (secStart !== -1) {
          secEnd = i;
          break;
        }
        if (m[1].trim().toLowerCase() === entry.sectionTitle.toLowerCase()) {
          secStart = i;
          matchedSectionPolicy = (m[2]?.toLowerCase() as PolicyLevel | undefined) ?? 'ask';
        }
      }
    }

    const effectiveSectionPolicy = secStart === -1 ? entry.sectionPolicy : matchedSectionPolicy;
    const fieldTag =
      entry.fieldPolicy && entry.fieldPolicy !== effectiveSectionPolicy
        ? ` [${entry.fieldPolicy}]`
        : '';
    const newLine = `- ${cleanKey}${fieldTag}: ${cleanVal}`;

    if (secStart === -1) {
      if (lines.length > 0 && lines[lines.length - 1].trim() !== '') {
        lines.push('');
      }
      lines.push(`## ${entry.sectionTitle} [${entry.sectionPolicy}]`);
      lines.push(newLine);
      continue;
    }

    // Look for existing key within section bounds
    let updated = false;
    for (let i = secStart + 1; i < secEnd; i++) {
      const fm = lines[i].trim().match(FIELD_RE);
      if (fm && fm[1].trim().toLowerCase() === cleanKey.toLowerCase()) {
        lines[i] = newLine;
        updated = true;
        break;
      }
    }

    if (!updated) {
      // Insert after last non-empty line in section
      let insertAt = secStart + 1;
      for (let i = secEnd - 1; i > secStart; i--) {
        if (lines[i].trim() !== '') {
          insertAt = i + 1;
          break;
        }
      }
      lines.splice(insertAt, 0, newLine);
    }
  }

  return lines.join('\n');
}
