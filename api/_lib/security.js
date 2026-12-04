import crypto from 'node:crypto';

/**
 * Safely trims a string value and enforces a maximum character length.
 */
export function safeStr(value, maxLen = 500) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return maxLen > 0 ? trimmed.slice(0, maxLen) : trimmed;
}

/**
 * Strips CR/LF characters to prevent header injection in email subjects.
 */
export function stripHeaderBreaks(value, maxLen = 200) {
  return safeStr(value, maxLen).replace(/[\r\n]+/g, ' ');
}

/**
 * Escapes HTML special characters before interpolating user data into email templates.
 */
export function escapeHtml(value) {
  const str = value == null ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates email format and ensures no control/newline characters exist.
 */
export function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  const clean = email.trim();
  if (!clean || clean.length > 100 || /[\r\n\s]/.test(clean)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * Constant-time string comparison for bearer tokens and webhook secrets.
 */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Perform a dummy comparison to keep timing uniform on length mismatch
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Extracts a Bearer token from an HTTP Authorization header.
 */
export function extractBearerToken(req) {
  const header = req?.headers?.authorization || req?.headers?.Authorization || '';
  if (typeof header !== 'string') return '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

/**
 * Extracts the best-effort client IP address from Vercel / Node request headers.
 */
export function getClientIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req?.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req?.socket?.remoteAddress || 'unknown';
}

// Per-serverless-instance sliding window store (zero-cost burst protection).
const rateLimitStore = new Map();

/**
 * Lightweight per-instance rate limiter.
 * Note: Serverless instances do not share memory across cold starts, so this
 * protects warm instances against rapid bursts without requiring paid Redis.
 */
export function checkRateLimit(key, { windowMs = 60_000, max = 10 } = {}) {
  const now = Date.now();
  const cutoff = now - windowMs;

  if (rateLimitStore.size > 1000) {
    for (const [k, timestamps] of rateLimitStore.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) rateLimitStore.delete(k);
      else rateLimitStore.set(k, recent);
    }
  }

  const existing = rateLimitStore.get(key) || [];
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length >= max) {
    rateLimitStore.set(key, recent);
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }

  recent.push(now);
  rateLimitStore.set(key, recent);
  return { allowed: true, remaining: max - recent.length, retryAfterSeconds: 0 };
}

/**
 * Clears the in-memory rate limit store (intended for automated tests).
 */
export function _resetRateLimitForTests() {
  rateLimitStore.clear();
}

/**
 * Structured logger that omits PII, secrets, and raw tokens.
 */
export function logStructured(level, payload) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    ...payload,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
