import { createHmac } from 'node:crypto';
import type { DeviceType } from '@kconnect/shared';

export interface CapturedSessionContext {
  pageUrl: string | null;
  referrer: string | null;
  userAgent: string | null;
  ipHash: string | null;
  country: string | null;
  deviceType: DeviceType;
}

const ISO_COUNTRY_REGEX = /^[A-Z]{2}$/;
const IGNORED_COUNTRY_CODES = new Set(['XX', 'T1', 'ZZ']);

interface Ipv4RangeEntry {
  prefix: number;
  maskBits: number;
  country: string;
}

function parseIpv4ToUint32(ip: string): number | null {
  const cleaned = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = cleaned.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet < 0 || octet > 255) {
      return null;
    }
    result = ((result << 8) | octet) >>> 0;
  }
  return result;
}

function cidr(ip: string, maskBits: number, country: string): Ipv4RangeEntry {
  const num = parseIpv4ToUint32(ip) ?? 0;
  const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
  return { prefix: (num & mask) >>> 0, maskBits, country };
}

/**
 * Lightweight local GeoIP table for offline lookup without external network calls
 * (overridden when a trusted reverse-proxy GeoIP header such as CF-IPCountry is present).
 */
const LOCAL_GEOIP_RANGES: readonly Ipv4RangeEntry[] = [
  // Common Vietnam ISP allocations
  cidr('14.160.0.0', 11, 'VN'),
  cidr('27.64.0.0', 12, 'VN'),
  cidr('42.112.0.0', 13, 'VN'),
  cidr('113.160.0.0', 11, 'VN'),
  cidr('115.72.0.0', 13, 'VN'),
  cidr('116.96.0.0', 12, 'VN'),
  cidr('118.68.0.0', 14, 'VN'),
  cidr('123.16.0.0', 12, 'VN'),
  cidr('171.224.0.0', 11, 'VN'),
  cidr('203.113.128.0', 18, 'VN'),
  // Common Singapore / US / JP / EU ranges for deterministic local GeoIP lookup
  cidr('103.21.244.0', 22, 'SG'),
  cidr('8.8.8.0', 24, 'US'),
  cidr('1.1.1.0', 24, 'AU'),
  cidr('133.0.0.0', 8, 'JP'),
  cidr('185.0.0.0', 8, 'EU'),
];

function isPrivateOrLoopbackIpv4(value: number): boolean {
  const first = (value >>> 24) & 0xff;
  const second = (value >>> 16) & 0xff;
  if (first === 10 || first === 127 || first === 0) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 169 && second === 254) return true;
  return false;
}

export function normalizeRawIp(rawIp: string | null | undefined): string | null {
  if (!rawIp) {
    return null;
  }
  const first = rawIp.split(',')[0]?.trim() ?? '';
  if (!first) {
    return null;
  }
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

/**
 * Produces a non-reversible keyed HMAC-SHA256 digest of the client IP (truncated to 32 hex chars).
 * Guarantees no raw IP address is ever persisted (docs/11-security.md §8, T1.2.3).
 */
export function hashClientIp(rawIp: string | null | undefined, keyMaterial: string): string | null {
  const normalized = normalizeRawIp(rawIp);
  if (!normalized) {
    return null;
  }
  return createHmac('sha256', keyMaterial).update(`ip:${normalized}`).digest('hex').slice(0, 32);
}

export function lookupCountryFromIp(
  rawIp: string | null | undefined,
  headerCountry?: string | null,
): string | null {
  if (headerCountry) {
    const upper = headerCountry.trim().toUpperCase();
    if (ISO_COUNTRY_REGEX.test(upper) && !IGNORED_COUNTRY_CODES.has(upper)) {
      return upper;
    }
  }

  const normalized = normalizeRawIp(rawIp);
  if (!normalized) {
    return null;
  }

  const ipv4 = parseIpv4ToUint32(normalized);
  if (ipv4 === null || isPrivateOrLoopbackIpv4(ipv4)) {
    return null;
  }

  for (const entry of LOCAL_GEOIP_RANGES) {
    const mask = entry.maskBits === 0 ? 0 : (~0 << (32 - entry.maskBits)) >>> 0;
    if ((ipv4 & mask) >>> 0 === entry.prefix) {
      return entry.country;
    }
  }

  return null;
}

export function detectDeviceType(userAgent: string | null | undefined): DeviceType {
  if (!userAgent || !userAgent.trim()) {
    return 'unknown';
  }
  const ua = userAgent.toLowerCase();
  if (
    ua.includes('bot') ||
    ua.includes('crawler') ||
    ua.includes('spider') ||
    ua.includes('headless')
  ) {
    return 'bot';
  }
  if (
    ua.includes('ipad') ||
    ua.includes('tablet') ||
    (ua.includes('android') && !ua.includes('mobile'))
  ) {
    return 'tablet';
  }
  if (ua.includes('iphone') || ua.includes('mobile') || ua.includes('ipod')) {
    return 'mobile';
  }
  if (
    ua.includes('mozilla') ||
    ua.includes('chrome') ||
    ua.includes('safari') ||
    ua.includes('firefox') ||
    ua.includes('edg/')
  ) {
    return 'desktop';
  }
  return 'unknown';
}

export function sanitizeUrlContext(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().slice(0, 2048);
  } catch {
    return null;
  }
}

export function summarizeUserAgent(userAgent: string | null | undefined): string | null {
  if (!userAgent || !userAgent.trim()) {
    return null;
  }
  return userAgent.trim().slice(0, 256);
}

export function buildSessionContext(params: {
  pageUrl?: string | null;
  referrer?: string | null;
  userAgent?: string | null;
  rawIp?: string | null;
  headerCountry?: string | null;
  keyMaterial: string;
}): CapturedSessionContext {
  const userAgent = summarizeUserAgent(params.userAgent);
  return {
    pageUrl: sanitizeUrlContext(params.pageUrl),
    referrer: sanitizeUrlContext(params.referrer),
    userAgent,
    ipHash: hashClientIp(params.rawIp, params.keyMaterial),
    country: lookupCountryFromIp(params.rawIp, params.headerCountry),
    deviceType: detectDeviceType(userAgent),
  };
}
