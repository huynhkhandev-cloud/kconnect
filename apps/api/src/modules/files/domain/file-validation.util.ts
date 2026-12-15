import {
  ALLOWED_FILE_EXTENSIONS,
  IMAGE_MIME_TYPES,
  type AllowedFileExtension,
} from '@kconnect/shared';

export interface ValidatedFileMetadata {
  extension: AllowedFileExtension;
  detectedMime: string;
  sanitizedOriginalName: string;
  isImage: boolean;
}

const ALLOWED_EXTENSION_SET = new Set<string>(ALLOWED_FILE_EXTENSIONS);
const IMAGE_MIME_SET = new Set<string>(IMAGE_MIME_TYPES);

const DANGEROUS_DOUBLE_EXTENSIONS = new Set([
  'svg',
  'html',
  'htm',
  'xhtml',
  'js',
  'mjs',
  'cjs',
  'php',
  'phtml',
  'exe',
  'bat',
  'cmd',
  'sh',
  'bash',
  'ps1',
  'dll',
  'jsp',
  'asp',
  'aspx',
]);

const HTML_OR_SVG_SIGNATURES = [
  /^\s*<!doctype\s+html/i,
  /^\s*<html[\s>]/i,
  /^\s*<svg[\s>]/i,
  /^\s*<script[\s>]/i,
  /^\s*<iframe[\s>]/i,
  /^\s*<body[\s>]/i,
  /^\s*<\?xml[\s\S]{0,200}<svg/i,
  /<script[\s>]/i,
];

function startsWithBytes(buf: Buffer, sig: readonly number[]): boolean {
  if (buf.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) return false;
  }
  return true;
}

/**
 * Inspects file magic bytes to identify the true content family (docs/11-security.md §7).
 * Rejects disguised SVG/HTML/executables and mismatches against the declared extension.
 */
export function detectMagicMime(buffer: Buffer, declaredExt: AllowedFileExtension): string | null {
  if (buffer.length === 0) {
    return null;
  }

  // JPEG: FF D8 FF
  if (startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }

  // GIF87a / GIF89a
  if (
    startsWithBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(buffer, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return 'image/gif';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    startsWithBytes(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // PDF: %PDF-
  if (startsWithBytes(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return 'application/pdf';
  }

  // ZIP / OOXML (PK\x03\x04, PK\x05\x06, PK\x07\x08)
  if (
    startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(buffer, [0x50, 0x4b, 0x07, 0x08])
  ) {
    if (declaredExt === 'docx') {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
    if (declaredExt === 'xlsx') {
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }
    if (declaredExt === 'pptx') {
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    }
    return 'application/zip';
  }

  // OLE2 legacy Microsoft Office (doc, xls, ppt): D0 CF 11 E0 A1 B1 1A E1
  if (startsWithBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (declaredExt === 'doc') return 'application/msword';
    if (declaredExt === 'xls') return 'application/vnd.ms-excel';
    if (declaredExt === 'ppt') return 'application/vnd.ms-powerpoint';
    return 'application/x-ole-storage';
  }

  // Plain text / CSV: no NUL bytes, valid UTF-8, and MUST NOT contain HTML/SVG/script markup
  if (declaredExt === 'txt' || declaredExt === 'csv') {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0x00)) {
      return null;
    }
    // Reject obvious binary executables (ELF, Mach-O, PE/MZ)
    if (
      startsWithBytes(sample, [0x7f, 0x45, 0x4c, 0x46]) ||
      startsWithBytes(sample, [0x4d, 0x5a])
    ) {
      return null;
    }
    const text = sample.toString('utf8');
    if (HTML_OR_SVG_SIGNATURES.some((re) => re.test(text))) {
      return null;
    }
    return declaredExt === 'csv' ? 'text/csv' : 'text/plain';
  }

  return null;
}

const EXTENSION_EXPECTED_MIMES: Record<AllowedFileExtension, readonly string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  gif: ['image/gif'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  txt: ['text/plain'],
  csv: ['text/csv'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  zip: ['application/zip'],
};

/**
 * Strips path separators, control characters, and traversal sequences from display filenames.
 */
export function sanitizeDisplayFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? 'file';
  const stripped = Array.from(base)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f && !'"<>|:*?'.includes(ch);
    })
    .join('');
  const cleaned = stripped.replace(/\.\.+/g, '.').trim();
  if (!cleaned || cleaned === '.') {
    return 'attachment';
  }
  return cleaned.length > 180 ? cleaned.slice(0, 180) : cleaned;
}

/**
 * Validates filename extension, blocks dangerous double extensions, checks magic bytes,
 * and asserts extension ↔ detected MIME class match.
 */
export function validateUploadedFile(
  originalName: string,
  buffer: Buffer,
): ValidatedFileMetadata | null {
  const sanitized = sanitizeDisplayFilename(originalName);
  const parts = sanitized.split('.');
  if (parts.length < 2) {
    return null;
  }

  const rawExt = parts[parts.length - 1]?.toLowerCase() ?? '';
  if (!ALLOWED_EXTENSION_SET.has(rawExt)) {
    return null;
  }

  // Reject dangerous double extensions such as `evil.svg.png` or `shell.php.jpg`
  if (parts.length >= 3) {
    for (let i = 1; i < parts.length - 1; i++) {
      const innerExt = parts[i]?.toLowerCase() ?? '';
      if (DANGEROUS_DOUBLE_EXTENSIONS.has(innerExt)) {
        return null;
      }
    }
  }

  const extension = rawExt as AllowedFileExtension;
  const detectedMime = detectMagicMime(buffer, extension);
  if (!detectedMime) {
    return null;
  }

  const expectedMimes = EXTENSION_EXPECTED_MIMES[extension];
  if (!expectedMimes.includes(detectedMime)) {
    return null;
  }

  return {
    extension,
    detectedMime,
    sanitizedOriginalName: sanitized,
    isImage: IMAGE_MIME_SET.has(detectedMime),
  };
}

export function isInlineImageMime(mimeType: string): boolean {
  return IMAGE_MIME_SET.has(mimeType);
}
