import {
  decryptFileBytes,
  isEncryptedPrivacyGuardBytes,
} from './fileCrypto';
import type { VaultSessionKey } from './vaultCrypto';

/**
 * 100% local, zero-dependency document text extractor for PrivacyGuard.
 * Supports: .txt, .md, .word, .pdf, .log, .csv, .json, .xml, .html, .doc, .docx, .rtf, .odt, .pgenc, .pgvault
 *
 * Security hardening:
 * - Strict upload byte limit (15 MB)
 * - ZIP-bomb protection (max 500 entries, max 20 MB total uncompressed output)
 * - Lazy dynamic import of the PDF reader so pdfjs-dist never bloats the initial bundle
 * - Transparent local decryption of AES-256-GCM .pgenc / .pgvault files
 * - Zero external network calls
 */

export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  '.txt',
  '.md',
  '.word',
  '.pdf',
  '.log',
  '.csv',
  '.json',
  '.xml',
  '.html',
  '.doc',
  '.docx',
  '.rtf',
  '.odt',
  '.pgenc',
  '.pgvault',
] as const;

export type SupportedDocumentExtension = (typeof SUPPORTED_DOCUMENT_EXTENSIONS)[number];

export const SUPPORTED_DOCUMENT_ACCEPT = [
  ...SUPPORTED_DOCUMENT_EXTENSIONS,
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'text/xml',
  'application/json',
  'application/xml',
  'application/pdf',
  'application/rtf',
  'text/rtf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
].join(',');

export const MAX_DOCUMENT_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB ZIP-bomb cap

export interface LoadedDocumentResult {
  text: string;
  detectedFormat: string;
  filename: string;
  byteLength: number;
}

export interface LoadDocumentOptions {
  /** Keep raw XML/HTML markup intact (useful for FormFiller tag/label extraction). */
  preserveMarkup?: boolean;
  /** Optional active vault session key to transparently unlock matching .pgenc/.pgvault files. */
  sessionKey?: VaultSessionKey | null;
  /** Optional explicit passphrase to decrypt .pgenc/.pgvault files. */
  passphrase?: string;
  /** Internal recursion guard for nested encrypted containers. */
  _depth?: number;
}

// ============================================================================
// Text & Encoding Helpers
// ============================================================================

const CP1252_EXTRA: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

function decodeCp1252Byte(byte: number): string {
  const b = byte & 0xff;
  const mapped = CP1252_EXTRA[b];
  return String.fromCharCode(mapped ?? b);
}

function decodeCp1252Bytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += decodeCp1252Byte(bytes[i]);
  }
  return out;
}

function decodePlainTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    // UTF-16BE -> swap pairs to LE
    const swapped = new Uint8Array(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1];
      swapped[i - 1] = bytes[i];
    }
    return new TextDecoder('utf-16le').decode(swapped);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return decodeCp1252Bytes(bytes);
  }
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function normalizeExtractedText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ============================================================================
// Hardened Zero-Dependency ZIP Reader (for .docx & .odt)
// ============================================================================

async function inflateRawBytes(compressed: Uint8Array, expectedMaxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    void writer.write(copy).then(() => writer.close()).catch(() => {});

    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > expectedMaxBytes) {
          await reader.cancel();
          throw new Error('Archive exceeds maximum safe uncompressed size (20 MB).');
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  // Fallback for older Node environments without global DecompressionStream
  const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<{
    inflateRawSync: (buf: Uint8Array, opts: { maxOutputLength: number }) => Uint8Array;
  }>;
  const zlib = await dynamicImport('node:zlib');
  const inflated = zlib.inflateRawSync(compressed, { maxOutputLength: expectedMaxBytes });
  return new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
}

async function readZipEntries(
  bytes: Uint8Array,
  wantedPredicate: (entryName: string) => boolean
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end (max 64KB comment)
  const minPos = Math.max(0, bytes.length - 65_557);
  let eocdOffset = -1;
  for (let pos = bytes.length - 22; pos >= minPos; pos -= 1) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid or truncated ZIP archive.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`Archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
  }
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset > bytes.length || cdSize > bytes.length - cdOffset) {
    throw new Error('Corrupt ZIP central directory bounds.');
  }

  const results = new Map<string, Uint8Array>();
  let totalUncompressed = 0;
  let cursor = cdOffset;
  const utf8 = new TextDecoder('utf-8');

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;

    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameStart = cursor + 46;
    const entryName = utf8.decode(bytes.subarray(nameStart, nameStart + nameLen));
    cursor = nameStart + nameLen + extraLen + commentLen;

    if (!wantedPredicate(entryName)) continue;

    if (uncompSize > MAX_ZIP_UNCOMPRESSED_BYTES || totalUncompressed + uncompSize > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds maximum safe uncompressed size (20 MB).');
    }

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupt ZIP local header for "${entryName}".`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      throw new Error(`Truncated ZIP entry data for "${entryName}".`);
    }

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      data = rawSlice;
    } else if (method === 8) {
      data = await inflateRawBytes(rawSlice, MAX_ZIP_UNCOMPRESSED_BYTES - totalUncompressed);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} in "${entryName}".`);
    }

    totalUncompressed += data.byteLength;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds maximum safe uncompressed size (20 MB).');
    }
    results.set(entryName, data);
  }

  return results;
}

// ============================================================================
// DOCX (.docx) & OpenDocument (.odt) XML Text Extraction
// ============================================================================

function extractTextFromDocxXml(xml: string): string {
  const prepared = xml
    // Strip internal Word field instruction code (e.g. HYPERLINK/MERGEFIELD formulas)
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/gi, '')
    .replace(/<w:tab\b[^>]*\/>/gi, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, '\n')
    .replace(/<\/w:tc>/gi, '\t')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return normalizeExtractedText(decodeXmlEntities(prepared));
}

function extractTextFromOdtXml(xml: string): string {
  const prepared = xml
    .replace(/<text:tab\b[^>]*\/>/gi, '\t')
    .replace(/<text:line-break\b[^>]*\/>/gi, '\n')
    .replace(/<text:s\b[^>]*text:c="(\d+)"[^>]*\/>/gi, (_m, n) =>
      ' '.repeat(Math.min(64, Math.max(1, parseInt(n, 10) || 1)))
    )
    .replace(/<text:s\b[^>]*\/>/gi, ' ')
    .replace(/<\/table:table-cell>/gi, '\t')
    .replace(/<\/table:table-row>/gi, '\n')
    .replace(/<\/text:(?:p|h)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return normalizeExtractedText(decodeXmlEntities(prepared));
}

async function extractTextFromZipOfficeDocument(
  bytes: Uint8Array
): Promise<{ text: string; detectedFormat: 'docx' | 'odt' }> {
  const entries = await readZipEntries(
    bytes,
    (name) =>
      name === 'word/document.xml' ||
      /^word\/header\d*\.xml$/i.test(name) ||
      /^word\/footer\d*\.xml$/i.test(name) ||
      name === 'content.xml'
  );

  const utf8 = new TextDecoder('utf-8');
  if (entries.has('word/document.xml')) {
    const parts: string[] = [];
    const headerKeys = Array.from(entries.keys())
      .filter((k) => /^word\/header\d*\.xml$/i.test(k))
      .sort();
    const footerKeys = Array.from(entries.keys())
      .filter((k) => /^word\/footer\d*\.xml$/i.test(k))
      .sort();

    for (const k of headerKeys) {
      const txt = extractTextFromDocxXml(utf8.decode(entries.get(k)!));
      if (txt) parts.push(txt);
    }
    const body = extractTextFromDocxXml(utf8.decode(entries.get('word/document.xml')!));
    if (body) parts.push(body);
    for (const k of footerKeys) {
      const txt = extractTextFromDocxXml(utf8.decode(entries.get(k)!));
      if (txt) parts.push(txt);
    }
    return { text: normalizeExtractedText(parts.join('\n\n')), detectedFormat: 'docx' };
  }

  if (entries.has('content.xml')) {
    const body = extractTextFromOdtXml(utf8.decode(entries.get('content.xml')!));
    return { text: body, detectedFormat: 'odt' };
  }

  throw new Error('ZIP archive does not contain a readable DOCX (word/document.xml) or ODT (content.xml) document.');
}

// ============================================================================
// Rich Text Format (.rtf) Parser
// ============================================================================

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'pict',
  'object',
  'themedata',
  'colorschememapping',
  'datastore',
  'latentstyles',
  'listtable',
  'listoverridetable',
  'xmlnstbl',
  'rsidtbl',
  'revtbl',
  'generator',
  'operator',
  'mmathPr',
  'fldinst',
]);

export function extractTextFromRtf(rtfSource: string): string {
  const stack: Array<{ uc: number; skip: boolean }> = [];
  let uc = 1;
  let skip = false;
  let ignorablePending = false;
  let out = '';

  let i = 0;
  const len = rtfSource.length;

  while (i < len) {
    const ch = rtfSource[i];

    if (ch === '{') {
      stack.push({ uc, skip });
      ignorablePending = false;
      i += 1;
      continue;
    }

    if (ch === '}') {
      const prev = stack.pop();
      if (prev) {
        uc = prev.uc;
        skip = prev.skip;
      }
      ignorablePending = false;
      i += 1;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }

    if (ch === '\\') {
      i += 1;
      if (i >= len) break;
      const next = rtfSource[i];

      if (next === '*') {
        ignorablePending = true;
        i += 1;
        continue;
      }

      if (next === '\\' || next === '{' || next === '}') {
        if (!skip) out += next;
        i += 1;
        continue;
      }

      if (next === '~') {
        if (!skip) out += ' ';
        i += 1;
        continue;
      }

      if (next === '_' || next === '-') {
        if (!skip) out += '-';
        i += 1;
        continue;
      }

      if (next === '\r' || next === '\n') {
        if (!skip) out += '\n';
        i += 1;
        continue;
      }

      // Hex escape \'xx (Windows-1252)
      if (next === "'" && i + 2 < len) {
        const hex = rtfSource.slice(i + 1, i + 3);
        const code = parseInt(hex, 16);
        if (!skip && Number.isFinite(code)) {
          out += decodeCp1252Byte(code);
        }
        i += 3;
        continue;
      }

      // Control word \word[param][optional space]
      let word = '';
      while (i < len && /[a-zA-Z]/.test(rtfSource[i])) {
        word += rtfSource[i];
        i += 1;
      }

      let paramStr = '';
      if (i < len && (rtfSource[i] === '-' || /[0-9]/.test(rtfSource[i]))) {
        if (rtfSource[i] === '-') {
          paramStr += '-';
          i += 1;
        }
        while (i < len && /[0-9]/.test(rtfSource[i])) {
          paramStr += rtfSource[i];
          i += 1;
        }
      }
      if (i < len && rtfSource[i] === ' ') {
        i += 1;
      }

      if (ignorablePending) {
        skip = true;
        ignorablePending = false;
        continue;
      }

      if (RTF_SKIP_DESTINATIONS.has(word)) {
        skip = true;
        continue;
      }

      if (word === 'uc' && paramStr) {
        const n = parseInt(paramStr, 10);
        if (Number.isFinite(n) && n >= 0) uc = n;
        continue;
      }

      if (word === 'u' && paramStr) {
        let code = parseInt(paramStr, 10);
        if (Number.isFinite(code)) {
          if (code < 0) code += 65536;
          if (!skip) out += String.fromCharCode(code);
        }
        // Skip uc fallback replacement chars (each \'xx counts as 1 char)
        let toSkip = uc;
        while (toSkip > 0 && i < len) {
          if (rtfSource[i] === '\\' && rtfSource[i + 1] === "'" && i + 3 < len) {
            i += 4;
          } else if (rtfSource[i] === '{' || rtfSource[i] === '}') {
            break;
          } else {
            i += 1;
          }
          toSkip -= 1;
        }
        continue;
      }

      if (!skip) {
        if (word === 'par' || word === 'line' || word === 'row') {
          out += '\n';
        } else if (word === 'tab' || word === 'cell') {
          out += '\t';
        } else if (word === 'emdash') {
          out += '—';
        } else if (word === 'endash') {
          out += '–';
        } else if (word === 'lquote') {
          out += '‘';
        } else if (word === 'rquote') {
          out += '’';
        } else if (word === 'ldblquote') {
          out += '“';
        } else if (word === 'rdblquote') {
          out += '”';
        } else if (word === 'bullet') {
          out += '•';
        }
      }
      continue;
    }

    ignorablePending = false;
    if (!skip) {
      out += ch;
    }
    i += 1;
  }

  return normalizeExtractedText(out);
}

// ============================================================================
// Legacy MS Word Binary OLE2 / CFBF (.doc) Reader (with Piece Table support)
// ============================================================================

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

function hasOle2Magic(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i += 1) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function readOle2Streams(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  const miniSectorShift = view.getUint16(32, true);
  if (sectorShift < 9 || sectorShift > 12) {
    throw new Error('Unsupported OLE2 sector size.');
  }
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = view.getUint32(48, true);
  const miniStreamCutoff = view.getUint32(56, true);
  const firstMiniFatSector = view.getUint32(60, true);
  const firstDifatSector = view.getUint32(68, true);
  const numDifatSectors = view.getUint32(72, true);

  const sectorOffset = (sec: number) => (sec + 1) * sectorSize;

  // Build DIFAT list of FAT sector indices
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i += 1) {
    const s = view.getUint32(76 + i * 4, true);
    if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
  }
  let difatSec = firstDifatSector;
  let difatGuard = 0;
  while (difatSec !== ENDOFCHAIN && difatSec !== FREESECT && difatGuard < numDifatSectors + 2) {
    const off = sectorOffset(difatSec);
    if (off + sectorSize > bytes.length) break;
    const entries = sectorSize / 4 - 1;
    for (let i = 0; i < entries; i += 1) {
      const s = view.getUint32(off + i * 4, true);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    difatSec = view.getUint32(off + entries * 4, true);
    difatGuard += 1;
  }

  // Build FAT table
  const fat: number[] = [];
  for (const fsSec of fatSectors) {
    const off = sectorOffset(fsSec);
    if (off + sectorSize > bytes.length) continue;
    for (let i = 0; i < sectorSize; i += 4) {
      fat.push(view.getUint32(off + i, true));
    }
  }

  const readChain = (startSec: number, maxLen?: number): Uint8Array => {
    const chunks: Uint8Array[] = [];
    const visited = new Set<number>();
    let sec = startSec;
    let total = 0;
    while (sec !== ENDOFCHAIN && sec !== FREESECT && !visited.has(sec)) {
      visited.add(sec);
      const off = sectorOffset(sec);
      if (off + sectorSize > bytes.length) break;
      chunks.push(bytes.subarray(off, off + sectorSize));
      total += sectorSize;
      if (maxLen !== undefined && total >= maxLen) break;
      sec = sec < fat.length ? fat[sec] : ENDOFCHAIN;
    }
    const finalLen = maxLen !== undefined ? Math.min(maxLen, total) : total;
    const out = new Uint8Array(finalLen);
    let pos = 0;
    for (const c of chunks) {
      const take = Math.min(c.length, finalLen - pos);
      out.set(c.subarray(0, take), pos);
      pos += take;
      if (pos >= finalLen) break;
    }
    return out;
  };

  // Read Directory Stream
  const dirBytes = readChain(firstDirSector);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const utf16 = new TextDecoder('utf-16le');

  interface DirEntry {
    name: string;
    type: number;
    startSec: number;
    size: number;
  }
  const entries: DirEntry[] = [];
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = dirView.getUint16(off + 64, true);
    const type = dirView.getUint8(off + 66);
    if (type === 0 || nameLen < 2 || nameLen > 64) continue;
    const name = utf16.decode(dirBytes.subarray(off, off + nameLen - 2));
    const startSec = dirView.getUint32(off + 116, true);
    const size = dirView.getUint32(off + 120, true);
    entries.push({ name, type, startSec, size });
  }

  // MiniStream (from Root Entry, type === 5) & MiniFAT
  const rootEntry = entries.find((e) => e.type === 5);
  const miniStream = rootEntry ? readChain(rootEntry.startSec, rootEntry.size) : new Uint8Array(0);
  const miniFatRaw =
    firstMiniFatSector !== ENDOFCHAIN && firstMiniFatSector !== FREESECT
      ? readChain(firstMiniFatSector)
      : new Uint8Array(0);
  const miniFatView = new DataView(miniFatRaw.buffer, miniFatRaw.byteOffset, miniFatRaw.byteLength);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatRaw.length; i += 4) {
    miniFat.push(miniFatView.getUint32(i, true));
  }

  const readMiniChain = (startSec: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    const visited = new Set<number>();
    let sec = startSec;
    let pos = 0;
    while (sec !== ENDOFCHAIN && sec !== FREESECT && !visited.has(sec) && pos < size) {
      visited.add(sec);
      const off = sec * miniSectorSize;
      if (off + miniSectorSize > miniStream.length) break;
      const take = Math.min(miniSectorSize, size - pos);
      out.set(miniStream.subarray(off, off + take), pos);
      pos += take;
      sec = sec < miniFat.length ? miniFat[sec] : ENDOFCHAIN;
    }
    return out;
  };

  const streams = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (e.type !== 2) continue;
    if (e.size < miniStreamCutoff && miniStream.length > 0) {
      streams.set(e.name, readMiniChain(e.startSec, e.size));
    } else {
      streams.set(e.name, readChain(e.startSec, e.size));
    }
  }
  return streams;
}

function cleanWordBinaryText(raw: string): string {
  // Strip Word field codes (\x13 ... \x14 visible \x15) while preserving visible result text
  let out = '';
  let inFieldCode = false;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x13) {
      inFieldCode = true;
      continue;
    }
    if (code === 0x14) {
      inFieldCode = false;
      continue;
    }
    if (code === 0x15) {
      inFieldCode = false;
      continue;
    }
    if (inFieldCode) continue;
    if (code === 0x0d || code === 0x0b || code === 0x0c) {
      out += '\n';
    } else if (code === 0x07) {
      out += '\t';
    } else if (code === 0x09 || code === 0x0a || code >= 0x20) {
      out += raw[i];
    }
  }
  return normalizeExtractedText(out);
}

function extractTextFromWordPieceTable(
  wordDoc: Uint8Array,
  tableStream: Uint8Array
): string | null {
  if (wordDoc.length < 0x1b0) return null;
  const view = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const wIdent = view.getUint16(0, true);
  if (wIdent !== 0xa5ec && wIdent !== 0xa5dc) return null;

  const fcClx = view.getUint32(0x01a2, true);
  const lcbClx = view.getUint32(0x01a6, true);
  if (lcbClx === 0 || fcClx + lcbClx > tableStream.length) return null;

  // Walk Clx to find Pcdt (type === 0x02)
  const tblView = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);
  let pos = fcClx;
  const clxEnd = fcClx + lcbClx;
  while (pos < clxEnd) {
    const clxt = tableStream[pos];
    if (clxt === 0x01) {
      if (pos + 3 > clxEnd) return null;
      const cbGrpprl = tblView.getUint16(pos + 1, true);
      pos += 3 + cbGrpprl;
    } else if (clxt === 0x02) {
      if (pos + 5 > clxEnd) return null;
      const lcb = tblView.getUint32(pos + 1, true);
      const plcStart = pos + 5;
      if (plcStart + lcb > clxEnd || lcb < 4) return null;
      // PlcPcd: (n+1) 4-byte CPs followed by n 8-byte PCDs -> 4*(n+1) + 8*n = lcb => n = (lcb - 4) / 12
      const n = Math.floor((lcb - 4) / 12);
      if (n <= 0) return null;

      const utf16 = new TextDecoder('utf-16le');
      let assembled = '';
      for (let i = 0; i < n; i += 1) {
        const cpStart = tblView.getUint32(plcStart + i * 4, true);
        const cpEnd = tblView.getUint32(plcStart + (i + 1) * 4, true);
        const charCount = cpEnd - cpStart;
        if (charCount <= 0) continue;

        const pcdOff = plcStart + (n + 1) * 4 + i * 8;
        const fcCompressed = tblView.getUint32(pcdOff + 2, true);
        const isCompressedAnsi = (fcCompressed & 0x40000000) !== 0;
        const fcRaw = fcCompressed & 0x3fffffff;

        if (isCompressedAnsi) {
          const byteStart = fcRaw >>> 1;
          const byteEnd = Math.min(wordDoc.length, byteStart + charCount);
          if (byteStart < wordDoc.length) {
            assembled += decodeCp1252Bytes(wordDoc.subarray(byteStart, byteEnd));
          }
        } else {
          const byteStart = fcRaw;
          const byteEnd = Math.min(wordDoc.length, byteStart + charCount * 2);
          if (byteStart < wordDoc.length) {
            assembled += utf16.decode(wordDoc.subarray(byteStart, byteEnd));
          }
        }
      }
      const cleaned = cleanWordBinaryText(assembled);
      return cleaned.length > 0 ? cleaned : null;
    } else {
      break;
    }
  }
  return null;
}

function extractFallbackReadableRuns(bytes: Uint8Array): string {
  // Fallback heuristic for unusual legacy .doc files: extract UTF-16LE or CP1252 printable runs
  const runs: string[] = [];
  let current = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    const code = lo | (hi << 8);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xc0 && code <= 0x024f) ||
      code === 0x20ac ||
      code === 0x0a ||
      code === 0x0d ||
      code === 0x09
    ) {
      current += code === 0x0d ? '\n' : String.fromCharCode(code);
    } else {
      if (current.trim().length >= 8) runs.push(current.trim());
      current = '';
    }
  }
  if (current.trim().length >= 8) runs.push(current.trim());

  if (runs.length > 0) {
    return normalizeExtractedText(runs.join('\n'));
  }

  // Last resort: CP1252 printable runs
  let ascii = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if ((b >= 0x20 && b <= 0x7e) || b >= 0xc0 || b === 0x0a || b === 0x0d || b === 0x09) {
      ascii += b === 0x0d ? '\n' : decodeCp1252Byte(b);
    } else {
      if (ascii.trim().length >= 8) runs.push(ascii.trim());
      ascii = '';
    }
  }
  if (ascii.trim().length >= 8) runs.push(ascii.trim());
  return normalizeExtractedText(runs.join('\n'));
}

function extractTextFromOle2Doc(bytes: Uint8Array): string {
  const streams = readOle2Streams(bytes);
  const wordDoc = streams.get('WordDocument');
  if (wordDoc && wordDoc.length >= 12) {
    const view = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
    const flags = view.getUint16(10, true);
    const tableStreamName = (flags & 0x0200) !== 0 ? '1Table' : '0Table';
    const tableStream = streams.get(tableStreamName) ?? streams.get('1Table') ?? streams.get('0Table');
    if (tableStream) {
      const pieceText = extractTextFromWordPieceTable(wordDoc, tableStream);
      if (pieceText) return pieceText;
    }
    return extractFallbackReadableRuns(wordDoc);
  }
  return extractFallbackReadableRuns(bytes);
}

// ============================================================================
// Universal Document Loader (All 13 Formats)
// ============================================================================

function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

function startsWithAscii(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix.charCodeAt(i)) return false;
  }
  return true;
}

export async function extractTextFromDocumentBytes(
  bytes: Uint8Array,
  filename: string,
  options: LoadDocumentOptions = {}
): Promise<LoadedDocumentResult> {
  if (bytes.byteLength > MAX_DOCUMENT_UPLOAD_BYTES) {
    throw new Error('File exceeds 15 MB safety limit.');
  }

  const ext = getFileExtension(filename);

  // 0. PrivacyGuard AES-256-GCM Encrypted File (.pgenc / .pgvault)
  if (ext === '.pgenc' || ext === '.pgvault' || isEncryptedPrivacyGuardBytes(bytes)) {
    const depth = options._depth ?? 0;
    if (depth >= 1) {
      throw new Error('Nested encrypted PrivacyGuard containers are not permitted.');
    }
    const dec = await decryptFileBytes(bytes, {
      sessionKey: options.sessionKey,
      passphrase: options.passphrase,
    });
    if (!dec.ok) {
      throw new Error(
        dec.reason === 'wrong_secret'
          ? 'ENCRYPTED_FILE_NEEDS_PASSPHRASE'
          : dec.error
      );
    }
    const inner = await extractTextFromDocumentBytes(dec.file.bytes, dec.file.filename, {
      preserveMarkup: options.preserveMarkup,
      _depth: depth + 1,
    });
    return {
      ...inner,
      filename: dec.file.filename,
    };
  }

  // 1. PDF (magic %PDF- or .pdf extension) — lazy-loads the PDF reader only when needed!
  if (ext === '.pdf' || startsWithAscii(bytes, '%PDF-')) {
    const { getDocument } = await import('./pdfReader');
    const task = getDocument({ data: bytes.slice(), useWorkerFetch: false });
    const pages: string[] = [];
    try {
      const pdf = await task.promise;
      for (let number = 1; number <= pdf.numPages; number += 1) {
        const page = await pdf.getPage(number);
        const { items } = await page.getTextContent();
        pages.push(items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join(''));
      }
    } finally {
      await task.destroy();
    }
    const joined = normalizeExtractedText(pages.join('\n\n'));
    return {
      text: joined,
      detectedFormat: 'pdf',
      filename,
      byteLength: bytes.byteLength,
    };
  }

  // 2. PKZIP Office Containers (.docx, .odt, or ZIP disguised as .doc / .word)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05)
  ) {
    const { text, detectedFormat } = await extractTextFromZipOfficeDocument(bytes);
    return {
      text,
      detectedFormat,
      filename,
      byteLength: bytes.byteLength,
    };
  }

  // 3. Legacy Binary MS Word OLE2 / CFBF (.doc or .word)
  if (hasOle2Magic(bytes)) {
    const text = extractTextFromOle2Doc(bytes);
    return {
      text,
      detectedFormat: ext === '.word' ? 'word' : 'doc',
      filename,
      byteLength: bytes.byteLength,
    };
  }

  // Decode text payload (supports UTF-8, UTF-16LE/BE BOM, CP1252 fallback)
  const decodedText = decodePlainTextBytes(bytes);
  const trimmedStart = decodedText.trimStart();

  // 4. RTF (.rtf or RTF content disguised as .doc / .word)
  if (ext === '.rtf' || trimmedStart.startsWith('{\\rtf')) {
    return {
      text: extractTextFromRtf(decodedText),
      detectedFormat: 'rtf',
      filename,
      byteLength: bytes.byteLength,
    };
  }

  // 5. Text-based structured & plain formats (.txt, .md, .log, .csv, .json, .xml, .html, plaintext .word/.doc)
  const formatMap: Record<string, string> = {
    '.txt': 'txt',
    '.md': 'md',
    '.log': 'log',
    '.csv': 'csv',
    '.json': 'json',
    '.xml': 'xml',
    '.html': 'html',
    '.htm': 'html',
    '.word': 'word',
    '.doc': 'doc',
  };

  return {
    text: decodedText,
    detectedFormat: formatMap[ext] ?? 'txt',
    filename,
    byteLength: bytes.byteLength,
  };
}

export async function loadDocumentFile(
  file: File,
  options: LoadDocumentOptions = {}
): Promise<LoadedDocumentResult> {
  if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
    throw new Error('File exceeds 15 MB safety limit.');
  }
  const buffer = await file.arrayBuffer();
  return extractTextFromDocumentBytes(new Uint8Array(buffer), file.name, options);
}
