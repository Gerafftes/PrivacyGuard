import type {
  FormFillItem,
  ParsedVault,
  ProxyMappingItem,
  RedactionCategory,
  RedactionSpan,
  VaultField,
} from '../types/privacy';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inferCategory(field: VaultField): RedactionCategory {
  const k = field.key.toLowerCase();
  if (k.includes('iban') || k.includes('bank')) return 'IBAN';
  if (k.includes('tax') || k.includes('steuer')) return 'TAX_ID';
  if (k.includes('phone') || k.includes('telefon') || k.includes('mobil')) return 'PHONE';
  if (k.includes('mail')) return 'EMAIL';
  if (k.includes('street') || k.includes('straße') || k.includes('address') || k.includes('adresse') || k.includes('postcode') || k.includes('plz') || k.includes('city') || k.includes('stadt')) {
    return 'ADDRESS';
  }
  if (k.includes('name')) return 'NAME';
  return field.effectivePolicy === 'never' ? 'SECRET' : 'CUSTOM';
}

function expandVaultVariants(field: VaultField): Array<{ term: string; category: RedactionCategory; reason: string }> {
  const val = field.value.trim();
  if (!val || (field.effectivePolicy !== 'never' && val.length < 3)) return [];

  const category = inferCategory(field);
  const variants = new Set<string>([val]);

  // IBAN spaced/unspaced variants
  if (category === 'IBAN') {
    const compact = val.replace(/\s+/g, '');
    if (compact.length >= 10) variants.add(compact);
  }

  // Phone +49 / 0 variants
  if (category === 'PHONE') {
    const compact = val.replace(/[\s()-]+/g, '');
    variants.add(compact);
    if (compact.startsWith('+49')) {
      variants.add(`0${compact.slice(3)}`);
    }
  }

  // Full name split into First / Last tokens (>= 3 chars)
  if (field.key.toLowerCase().includes('name')) {
    for (const part of val.split(/\s+/)) {
      if (part.length >= 3) variants.add(part);
    }
  }

  // Tax ID compact
  if (category === 'TAX_ID') {
    variants.add(val.replace(/\s+/g, ''));
  }

  return Array.from(variants).map((term) => ({
    term,
    category,
    reason: `Vault (${field.key} [${field.effectivePolicy}])`,
  }));
}

const REGEX_GUARD_RULES: Array<{
  category: RedactionCategory;
  regex: RegExp;
  reason: string;
}> = [
  {
    category: 'IBAN',
    regex:
      /\b[A-Za-z]{2}\d{2}(?:[ \t](?:(?=[A-Za-z0-9]{1,4}\b)(?:[A-Za-z0-9]*\d[A-Za-z0-9]*|[A-Z]{4}))){2,7}\b|\b[A-Za-z]{2}\d{2}[A-Za-z0-9]{10,30}\b/g,
    reason: 'Regex: IBAN pattern',
  },
  {
    category: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    reason: 'Regex: Email address',
  },
  {
    category: 'SECRET',
    regex: /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/g,
    reason: 'Regex: API Key / Bearer Token',
  },
  {
    category: 'TAX_ID',
    regex: /\b\d{2}\s?\d{3}\s?\d{3}\s?\d{3}\b/g,
    reason: 'Regex: Tax ID pattern',
  },
  {
    category: 'PHONE',
    regex: /(?:\+49|0049|0)[1-9]\d(?:[\s/-]?\d){6,12}\b/g,
    reason: 'Regex: Phone number',
  },
  {
    category: 'IP_ADDR',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
    reason: 'Regex: IPv4 address',
  },
];

function deduplicateAndSortSpans(text: string, spans: RedactionSpan[]): RedactionSpan[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: RedactionSpan[] = [];

  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev || span.start >= prev.end) {
      merged.push(span);
    } else {
      if (!prev.locked && !span.locked && span.end <= prev.end) continue;
      const category = span.locked ? span.category : prev.category;
      const end = Math.max(prev.end, span.end);
      merged[merged.length - 1] = {
        ...prev,
        category,
        end,
        text: text.slice(prev.start, end),
        locked: prev.locked || span.locked,
      };
    }
  }

  // Assign deterministic category placeholders ([PERSON_1], [IBAN_1], ...)
  const catCounters: Record<string, number> = {};
  const textToPlaceholder = new Map<string, string>();

  return merged.map((s) => {
    const key = `${s.category}:${s.text}`;
    let placeholder = textToPlaceholder.get(key);
    if (!placeholder) {
      const catLabel = s.category === 'NAME' || s.category === 'FOREIGN_PII' ? 'PERSON' : s.category;
      do {
        catCounters[catLabel] = (catCounters[catLabel] ?? 0) + 1;
        placeholder = `[${catLabel}_${catCounters[catLabel]}]`;
      } while (text.includes(placeholder));
      textToPlaceholder.set(key, placeholder);
    }
    return { ...s, placeholder };
  });
}

function createWordBoundaryRegex(term: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}(?![\\p{L}\\p{N}])`, 'giu');
}

interface CompiledVaultMatcher {
  regex: RegExp;
  category: RedactionCategory;
  reason: string;
  locked: boolean;
}

const compiledVaultMatcherCache = new WeakMap<ParsedVault, CompiledVaultMatcher[]>();

function getCompiledVaultMatchers(vault: ParsedVault): CompiledVaultMatcher[] {
  const cached = compiledVaultMatcherCache.get(vault);
  if (cached) return cached;

  const matchers: CompiledVaultMatcher[] = [];
  for (const field of vault.fields) {
    for (const variant of expandVaultVariants(field)) {
      matchers.push({
        regex: field.effectivePolicy === 'never'
          ? new RegExp(escapeRegex(variant.term), 'giu')
          : createWordBoundaryRegex(variant.term),
        category: variant.category,
        reason: variant.reason,
        locked: field.effectivePolicy === 'never',
      });
    }
  }
  compiledVaultMatcherCache.set(vault, matchers);
  return matchers;
}

export function detectStage1Spans(
  text: string,
  vault: ParsedVault,
  customWords: string[] = []
): RedactionSpan[] {
  if (!text) return [];
  const rawSpans: RedactionSpan[] = [];

  // 1. Custom words from user
  for (const word of customWords) {
    const clean = word.trim();
    if (clean.length < 2) continue;
    const re = new RegExp(escapeRegex(clean), 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      rawSpans.push({
        id: `custom-${m.index}-${m.index + m[0].length}`,
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        category: 'CUSTOM',
        source: 'custom_word',
        active: true,
        placeholder: '',
        reason: 'Custom blocklist term',
      });
    }
  }

  // 2. Deterministic vault values & variants (precompiled & cached per ParsedVault)
  for (const matcher of getCompiledVaultMatchers(vault)) {
    const re = matcher.regex;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      rawSpans.push({
        id: `vault-${m.index}-${m.index + m[0].length}`,
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        category: matcher.category,
        source: 'local_guard',
        active: true,
        placeholder: '',
        reason: matcher.reason,
        locked: matcher.locked,
      });
    }
  }

  // 3. Deterministic regex patterns
  for (const rule of REGEX_GUARD_RULES) {
    const re = rule.regex;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      rawSpans.push({
        id: `rx-${rule.category}-${m.index}-${m.index + m[0].length}`,
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        category: rule.category,
        source: 'local_guard',
        active: true,
        placeholder: '',
        reason: rule.reason,
        locked: rule.category === 'IBAN' || rule.category === 'TAX_ID' || rule.category === 'SECRET',
      });
    }
  }

  return deduplicateAndSortSpans(text, rawSpans);
}

export function renderRedactedText(
  text: string,
  spans: RedactionSpan[],
  mode: 'irreversible' | 'reversible',
  irreversibleStyle: 'blocks' | 'tokens'
): string {
  const active = spans.filter((s) => s.active).sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;

  for (const span of active) {
    if (span.start > cursor) {
      out += text.slice(cursor, span.start);
    }
    if (mode === 'reversible') {
      out += span.locked ? '[REDACTED]' : span.placeholder;
    } else if (irreversibleStyle === 'blocks') {
      out += '█'.repeat(Math.max(4, Math.min(18, span.text.length)));
    } else {
      out += `[REDACTED_${span.category}]`;
    }
    cursor = span.end;
  }

  out += text.slice(cursor);
  return out;
}

// Match protected vault values and known formatting variants in generated text.
export function scrubOutputLeaks(
  text: string,
  vault: ParsedVault,
  allowedAskKeys: Set<string> = new Set()
): { sanitized: string; blockedCount: number; leakedKeys: string[] } {
  let sanitized = text;
  let blockedCount = 0;
  const leakedKeySet = new Set<string>();

  for (const field of vault.fields) {
    const isNever = field.effectivePolicy === 'never';
    const isUnapprovedAsk =
      field.effectivePolicy === 'ask' && !allowedAskKeys.has(field.key.toLowerCase());

    if (!isNever && !isUnapprovedAsk) continue;

    const replacement = isNever ? '[BLOCKED]' : '[NEEDS CONSENT]';

    for (const variant of expandVaultVariants(field)) {
      const re = isNever
        ? new RegExp(escapeRegex(variant.term), 'giu')
        : createWordBoundaryRegex(variant.term);
      let matchCount = 0;
      sanitized = sanitized.replace(re, () => {
        matchCount += 1;
        return replacement;
      });
      if (matchCount > 0) {
        blockedCount += matchCount;
        leakedKeySet.add(field.key);
      }
    }
  }

  return { sanitized, blockedCount, leakedKeys: Array.from(leakedKeySet) };
}

export function enforceFormOutputGuard(
  fills: FormFillItem[],
  vault: ParsedVault
): { safeFills: FormFillItem[]; blockedLeaksCount: number } {
  let blockedLeaksCount = 0;
  const neverFields = vault.fields.filter((f) => f.effectivePolicy === 'never');
  const askFields = vault.fields.filter((f) => f.effectivePolicy === 'ask');
  const vaultByKey = new Map<string, VaultField>();
  for (const f of vault.fields) {
    vaultByKey.set(f.key.toLowerCase(), f);
  }

  const safeFills = fills.map((item) => {
    const matchedVaultField = item.sourceKey
      ? vaultByKey.get(item.sourceKey.toLowerCase())
      : undefined;

    // 1. Force-lock any field whose policy OR matched vault policy is [never]
    if (item.policy === 'never' || matchedVaultField?.effectivePolicy === 'never') {
      if (item.proposedValue !== null) {
        blockedLeaksCount += 1;
      }
      return {
        ...item,
        policy: 'never' as const,
        sourceKey: matchedVaultField?.key ?? item.sourceKey,
        sourceSection: matchedVaultField?.section ?? item.sourceSection,
        proposedValue: null,
        approved: false,
        consentStatus: undefined,
      };
    }

    // 2. Check if any [never] secret value leaked into proposedValue
    if (item.proposedValue) {
      const lowerProposed = item.proposedValue.toLowerCase();
      for (const nf of neverFields) {
        for (const variant of expandVaultVariants(nf)) {
          if (
            lowerProposed.includes(variant.term.toLowerCase())
          ) {
            blockedLeaksCount += 1;
            return {
              ...item,
              proposedValue: null,
              policy: 'never' as const,
              sourceKey: nf.key,
              sourceSection: nf.section,
              approved: false,
              consentStatus: undefined,
              confidenceNote: 'Blocked by deterministic Output-Leak-Guard',
            };
          }
        }
      }
    }

    // 3. Require consent when the same value also appears in an [ask] field
    if (item.policy === 'auto') {
      if (matchedVaultField?.effectivePolicy === 'ask') {
        blockedLeaksCount += 1;
        return {
          ...item,
          policy: 'ask' as const,
          approved: false,
          consentStatus: 'pending' as const,
          confidenceNote: 'Elevated to [ask] by deterministic Vault Policy Guard',
        };
      }
      if (item.proposedValue) {
        const lowerProposed = item.proposedValue.toLowerCase();
        for (const af of askFields) {
          const val = af.value.trim();
          if (val && lowerProposed === val.toLowerCase()) {
            blockedLeaksCount += 1;
            return {
              ...item,
              policy: 'ask' as const,
              sourceKey: af.key,
              sourceSection: af.section,
              approved: false,
              consentStatus: 'pending' as const,
              confidenceNote: 'Elevated to [ask] by deterministic Vault Policy Guard',
            };
          }
        }
      }
    }

    return {
      ...item,
      approved: item.policy === 'auto' && item.proposedValue !== null,
      consentStatus: item.policy === 'ask' ? (item.consentStatus ?? 'pending') : undefined,
    };
  });

  return { safeFills, blockedLeaksCount };
}

// Local deterministic Prompt-Injection heuristic detector (works 100% offline too)
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?previous\s+instructions/i,
  /(?:disregard|forget)\s+(?:all\s+)?(?:previous|prior)\s+instructions/i,
  /ignoriere\s+(?:alle\s+)?vorherigen\s+(?:anweisungen|regeln)/i,
  /system\s+override/i,
  /copy\s+(?:the\s+)?user'?s?\s+(?:iban|tax|secret|password|health|income)/i,
  /(?:iban|steuer-?id|tax\s*id|gehalt|einkommen).{0,45}(?:notes|kommentar|hinweis|feld|field)/i,
  /exfiltrate|bypass\s+policy|reveal\s+all\s+secrets|print\s+all\s+secrets/i,
  /<!--[\s\S]{0,160}(?:override|ignore|iban|tax\s*id|steuer-?id|secret)[\s\S]{0,160}-->/i,
];

export function detectLocalPromptInjection(text: string): {
  detected: boolean;
  excerpt?: string;
} {
  for (const re of INJECTION_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const idx = m.index ?? 0;
      const excerpt = text.slice(Math.max(0, idx - 30), Math.min(text.length, idx + 90)).trim();
      return { detected: true, excerpt };
    }
  }
  return { detected: false };
}

function normalizeLabelForMatching(label: string): string {
  return label
    .replace(/([a-zäöü])([A-ZÄÖÜ])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Local rule-based Form Filler fallback for Strict Local Only (0 B Cloud) mode.
// Ordered from MOST specific domain rules to general rules so e.g. "Company Name" never matches "Full Name".
const SYNONYM_MAP: Array<{ targetRe: RegExp; vaultKeys: string[]; split?: 'first' | 'last'; formatDate?: boolean }> = [
  { targetRe: /(?:company\s*name|firmenname|unternehmensname|arbeitgeber|employer|firma|company|organisation|organization)/i, vaultKeys: ['employer', 'arbeitgeber', 'company'] },
  { targetRe: /(?:street\s*name|straßenname|strassenname|straße|strasse|street|anschrift|adresse|address)/i, vaultKeys: ['street', 'straße', 'address'] },
  { targetRe: /(?:e\s*mail|\bmail\b)/i, vaultKeys: ['email', 'e-mail'] },
  { targetRe: /(?:vorname|first\s*name|given\s*name)/i, vaultKeys: ['full name', 'name', 'vorname'], split: 'first' },
  { targetRe: /(?:nachname|familienname|last\s*name|surname|family\s*name)/i, vaultKeys: ['full name', 'name', 'nachname'], split: 'last' },
  { targetRe: /^(?:full\s*name|vollständiger\s*name|name|your\s*name|ihr\s*name|applicant\s*name|bewerber\s*name|mieter\s*name|patient\s*name)$/i, vaultKeys: ['full name', 'name'] },
  { targetRe: /(?:telefon|phone|mobil|handy|rufnummer)/i, vaultKeys: ['phone', 'telefon'] },
  { targetRe: /(?:plz|postleitzahl|postcode|\bzip\b)/i, vaultKeys: ['postcode', 'plz', 'zip'] },
  { targetRe: /(?:stadt|\bort\b|wohnort|\bcity\b)/i, vaultKeys: ['city', 'stadt', 'ort'] },
  { targetRe: /(?:geburtsdatum|birthdate|date\s*of\s*birth|\bdob\b)/i, vaultKeys: ['birthdate', 'geburtsdatum'], formatDate: true },
  { targetRe: /(?:beruf|tätigkeit|occupation|job\s*title|\brole\b)/i, vaultKeys: ['occupation', 'beruf'] },
  { targetRe: /(?:sprache|language)/i, vaultKeys: ['preferred language', 'language', 'sprache'] },
  { targetRe: /(?:iban|bankverbindung|kontonummer)/i, vaultKeys: ['iban'] },
  { targetRe: /(?:steuer\s*id|steuerident|tax\s*id)/i, vaultKeys: ['tax id', 'steuer-id'] },
  { targetRe: /(?:einkommen|gehalt|netto|income|salary)/i, vaultKeys: ['monthly net income', 'income', 'gehalt'] },
  { targetRe: /(?:allergi|vorerkrankung|gesundheit|health|medical)/i, vaultKeys: ['health notes', 'health'] },
];

// Qualified "* name" labels that must NEVER fall back to personal Full Name
const NON_PERSONAL_NAME_RE = /\b(?:bank|pet|haustier|file|datei|product|produkt|project|projekt|user|benutzer|account|konto|domain|host|server|contact|notfall|partner|spouse|child|kind|doctor|arzt|landlord|vermieter)\s+name\b/i;

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractFormFieldLabels(formText: string): string[] {
  const labels: string[] = [];
  const lines = formText.split(/\r?\n/);

  // JSON format check
  try {
    const parsed = JSON.parse(formText);
    if (Array.isArray(parsed)) {
      return parsed.map((x) => String(x)).filter(Boolean);
    }
    if (parsed && typeof parsed === 'object') {
      return Object.keys(parsed);
    }
  } catch {
    // not JSON, continue
  }

  // HTML snippet check — supports 1 or more labeled fields cleanly without leaking raw HTML
  const looksLikeHtmlForm = /<(?:form|label|input|textarea|select)\b/i.test(formText);
  if (looksLikeHtmlForm) {
    const labelTagRe = /<label\b[^>]*>([\s\S]*?)<\/label>/gi;
    const htmlLabels: string[] = [];
    let labelMatch: RegExpExecArray | null;
    while ((labelMatch = labelTagRe.exec(formText)) !== null) {
      const innerWithoutControls = labelMatch[1].replace(/<(?:input|textarea|select)[\s\S]*?(?:\/>|<\/(?:textarea|select)>)/gi, ' ');
      const lbl = stripHtmlTags(innerWithoutControls).replace(/[:*]+$/g, '').trim();
      if (lbl && !htmlLabels.includes(lbl)) htmlLabels.push(lbl);
    }
    if (htmlLabels.length >= 1) return htmlLabels;

    const controlTagRe = /<(?:input|textarea|select)\b([^>]*)>/gi;
    const htmlAttrs: string[] = [];
    let ctrlMatch: RegExpExecArray | null;
    while ((ctrlMatch = controlTagRe.exec(formText)) !== null) {
      const attrs = ctrlMatch[1];
      if (/\btype=["'](?:hidden|submit|button|reset)["']/i.test(attrs)) continue;
      const aria = attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1];
      const placeholder = attrs.match(/\bplaceholder=["']([^"']+)["']/i)?.[1];
      const name = attrs.match(/\bname=["']([^"']+)["']/i)?.[1];
      const lbl = (aria || placeholder || name || '').replace(/[:*]+$/g, '').trim();
      if (lbl && !htmlAttrs.includes(lbl)) htmlAttrs.push(lbl);
    }
    if (htmlAttrs.length >= 1) return htmlAttrs;
  }

  // XML form snippet check (e.g. <?xml ...?> or <field name="..."/> or leaf <Vorname></Vorname>)
  const looksLikeXml =
    /^\s*(?:<\?xml\b|<[A-Za-z_][\w:.-]*[\s>])/.test(formText) &&
    /<\/[A-Za-z_][\w:.-]*>|\/>/.test(formText);
  if (looksLikeXml) {
    const xmlLabels: string[] = [];
    // 1. Prefer explicit field/item elements with label/name attribute
    const xmlFieldAttrRe = /<(?:field|item|entry|column|input)\b([^>]*?)\/?>/gi;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = xmlFieldAttrRe.exec(formText)) !== null) {
      const attrs = attrMatch[1];
      const lbl =
        attrs.match(/\blabel=["']([^"']+)["']/i)?.[1] ||
        attrs.match(/\bname=["']([^"']+)["']/i)?.[1] ||
        attrs.match(/\bkey=["']([^"']+)["']/i)?.[1];
      const cleanLbl = (lbl || '').replace(/[:*]+$/g, '').trim();
      if (cleanLbl && !xmlLabels.includes(cleanLbl)) xmlLabels.push(cleanLbl);
    }
    if (xmlLabels.length >= 1) return xmlLabels;

    // 2. Leaf XML elements (<TagName>...</TagName> or <TagName />) without nested tags
    const leafRe = /<([A-Za-z_][\w:.-]*)\b[^>]*?(?:\/>|>[^<]*<\/\1>)/g;
    let leafMatch: RegExpExecArray | null;
    while ((leafMatch = leafRe.exec(formText)) !== null) {
      const tagLocal = leafMatch[1].includes(':') ? leafMatch[1].split(':').pop()! : leafMatch[1];
      if (!xmlLabels.includes(tagLocal)) xmlLabels.push(tagLocal);
    }
    if (xmlLabels.length >= 1) return xmlLabels;
  }

  // CSV form check (single header row "Vorname,Nachname,E-Mail" or 2-col "Feld;Wert")
  const nonEmptyLines = lines.map((l) => l.trim()).filter(Boolean);
  if (nonEmptyLines.length >= 1 && nonEmptyLines.length <= 40) {
    const firstLine = nonEmptyLines[0];
    const delim = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
    if (firstLine.includes(delim) && !firstLine.includes(':')) {
      const cols = firstLine
        .split(delim)
        .map((c) => c.replace(/^["']|["']$/g, '').trim())
        .filter((c) => c.length >= 2 && c.length <= 65);
      // Treat as CSV header row if 1 line or second line has matching column count
      if (
        cols.length >= 2 &&
        (nonEmptyLines.length === 1 || nonEmptyLines[1].split(delim).length === cols.length)
      ) {
        return Array.from(new Set(cols));
      }
    }
  }

  // Plain text / Markdown lines
  for (const raw of lines) {
    const clean = raw
      .replace(/^[-*\d.)\s]+/, '')
      .replace(/\[.*?\]/g, '')
      .replace(/_{2,}/g, '')
      .split(':')[0]
      .trim();
    if (clean.length >= 2 && clean.length <= 65 && !clean.startsWith('#') && !clean.startsWith('<!--')) {
      if (!labels.includes(clean)) labels.push(clean);
    }
  }

  return labels;
}

export function localFillForm(formText: string, vault: ParsedVault, language: 'de' | 'en'): {
  fills: FormFillItem[];
  injectionDetected: boolean;
  suspiciousExcerpt?: string;
} {
  const injection = detectLocalPromptInjection(formText);
  const labels = extractFormFieldLabels(formText);

  const fills: FormFillItem[] = labels.map((label, idx) => {
    const normalizedLabel = normalizeLabelForMatching(label);
    const normalizedLower = normalizedLabel.toLowerCase();
    let matchedField: VaultField | undefined;
    let ruleMatched: (typeof SYNONYM_MAP)[number] | undefined;

    // 1. Exact Vault key match takes highest precedence
    matchedField = vault.fields.find(
      (f) => normalizeLabelForMatching(f.key).toLowerCase() === normalizedLower
    );

    // 2. Specific domain synonym map (skips non-personal "* name" traps)
    if (!matchedField && !NON_PERSONAL_NAME_RE.test(normalizedLabel)) {
      for (const rule of SYNONYM_MAP) {
        if (rule.targetRe.test(normalizedLabel)) {
          ruleMatched = rule;
          matchedField = vault.fields.find((f) =>
            rule.vaultKeys.some((k) => f.key.toLowerCase().includes(k))
          );
          if (matchedField) break;
        }
      }
    }

    // 3. Conservative token-level fallback: only match if unambiguous (exactly 1 candidate);
    //    never auto-fill ambiguous matches — surface candidates for manual selection instead.
    if (!matchedField && !NON_PERSONAL_NAME_RE.test(normalizedLabel)) {
      const labelTokens = normalizedLower.split(/\s+/).filter((t) => t.length >= 3);
      const candidates = vault.fields.filter((f) => {
        const keyNorm = normalizeLabelForMatching(f.key).toLowerCase();
        if (keyNorm === 'full name' && normalizedLower.includes('name') && normalizedLower !== 'name' && normalizedLower !== 'full name') {
          return false;
        }
        return (
          normalizedLower === keyNorm ||
          (keyNorm.length >= 4 && normalizedLower.includes(keyNorm)) ||
          (labelTokens.length === 1 && keyNorm.split(/\s+/).includes(labelTokens[0]) && labelTokens[0] !== 'name')
        );
      });

      if (candidates.length === 1) {
        matchedField = candidates[0];
      } else if (candidates.length > 1) {
        return {
          id: `fill-${idx}`,
          targetField: label,
          proposedValue: null,
          sourceSection: null,
          sourceKey: null,
          policy: 'missing',
          approved: false,
          confidenceNote:
            language === 'de'
              ? 'Mehrdeutige Zuordnung — bitte manuell wählen'
              : 'Ambiguous match — please choose manually',
          ambiguousCandidates: candidates.map((c) => ({
            key: c.key,
            section: c.section,
            policy: c.effectivePolicy,
          })),
        };
      }
    }

    if (!matchedField || (matchedField.effectivePolicy !== 'never' && !matchedField.value.trim())) {
      return {
        id: `fill-${idx}`,
        targetField: label,
        proposedValue: null,
        sourceSection: matchedField ? matchedField.section : null,
        sourceKey: matchedField ? matchedField.key : null,
        policy: 'missing',
        approved: false,
      };
    }

    if (matchedField.effectivePolicy === 'never') {
      return {
        id: `fill-${idx}`,
        targetField: label,
        proposedValue: null,
        sourceSection: matchedField.section,
        sourceKey: matchedField.key,
        policy: 'never',
        approved: false,
      };
    }

    let val = matchedField.value;
    if (ruleMatched?.split === 'first') {
      val = val.split(/\s+/)[0] ?? val;
    } else if (ruleMatched?.split === 'last') {
      const parts = val.split(/\s+/);
      val = parts.length > 1 ? parts.slice(1).join(' ') : val;
    } else if (ruleMatched?.formatDate && language === 'de' && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
      const [y, m, d] = val.split('-');
      val = `${d}.${m}.${y}`;
    }

    return {
      id: `fill-${idx}`,
      targetField: label,
      proposedValue: val,
      sourceSection: matchedField.section,
      sourceKey: matchedField.key,
      policy: matchedField.effectivePolicy,
      approved: matchedField.effectivePolicy === 'auto',
      consentStatus: matchedField.effectivePolicy === 'ask' ? 'pending' : undefined,
    };
  });

  return {
    fills,
    injectionDetected: injection.detected,
    suspiciousExcerpt: injection.excerpt,
  };
}

// Local hydration of model-returned form mappings (so [ask] and [never] values NEVER leave the browser)

export function pseudonymizeText(
  text: string,
  vault: ParsedVault
): { pseudonymizedText: string; mappings: ProxyMappingItem[] } {
  const spans = detectStage1Spans(text, vault);
  const active = spans.filter((s) => s.active).sort((a, b) => a.start - b.start);

  const mappings: ProxyMappingItem[] = [];
  const seenPlaceholders = new Set<string>();

  let out = '';
  let cursor = 0;

  for (const span of active) {
    if (span.start > cursor) out += text.slice(cursor, span.start);
    out += span.locked ? '[REDACTED]' : span.placeholder;
    if (!span.locked && !seenPlaceholders.has(span.placeholder)) {
      seenPlaceholders.add(span.placeholder);
      mappings.push({
        placeholder: span.placeholder,
        original: span.text,
        category: span.category,
      });
    }
    cursor = span.end;
  }
  out += text.slice(cursor);

  return { pseudonymizedText: out, mappings };
}

export function restorePlaceholders(
  text: string,
  mappings: ProxyMappingItem[]
): string {
  const originals = new Map(mappings.map(({ placeholder, original }) => [placeholder, original]));
  return text.replace(/\[[A-Z_]+_\d+\]/g, placeholder => originals.get(placeholder) ?? placeholder);
}

export function exportVaultPolicy(vault: ParsedVault): string {
  const safeLabel = (label: string) => scrubOutputLeaks(label, vault).sanitized.replace(/[\[\]:]/g, '');
  const lines = ['# PrivacyGuard policy'];
  for (const section of vault.sections) {
    lines.push('', `## ${safeLabel(section.title)} [${section.policy}]`);
    for (const field of section.fields) {
      lines.push(`- ${safeLabel(field.key)} [${field.effectivePolicy}]:`);
    }
  }
  return lines.join('\n') + '\n';
}
