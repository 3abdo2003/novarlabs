import nodemailer from 'nodemailer';
import { stripHeaderBreaks } from './security.js';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Reads email configuration from server-side environment variables,
 * preserving backwards compatibility with legacy FROM_EMAIL / TO_EMAIL / SMTP_*.
 */
export function getMailConfig(env = process.env) {
  const resendApiKey = (env.RESEND_API_KEY || '').trim();
  const smtpUser = (env.EMAIL_USER || env.SMTP_USER || '').trim();
  const smtpPass = (env.EMAIL_PASSWORD || env.SMTP_PASS || '').trim();
  const smtpHost = (env.EMAIL_HOST || env.SMTP_HOST || '').trim();
  const smtpPort = Number(env.EMAIL_PORT || env.SMTP_PORT || 587) || 587;
  const smtpSecure = String(env.EMAIL_SECURE || env.SMTP_SECURE || 'false') === 'true';

  const fromEmail = (env.EMAIL_FROM || env.FROM_EMAIL || smtpUser || '').trim();
  const ownerEmail = (env.OWNER_EMAIL || env.TO_EMAIL || 'support@novaralabs.eu').trim();
  const smtpFallbackEnabled = String(env.SMTP_FALLBACK_ENABLED || 'false') === 'true';

  const hasResend = Boolean(resendApiKey && fromEmail);
  const hasSmtp = Boolean(smtpHost && smtpPort && smtpUser && smtpPass);

  return {
    resendApiKey,
    fromEmail,
    ownerEmail,
    smtpFallbackEnabled,
    smtp: {
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      user: smtpUser,
      pass: smtpPass,
    },
    hasResend,
    hasSmtp,
  };
}

function isAmbiguousTimeoutOrReset(err) {
  if (!err) return false;
  const name = err.name || '';
  const code = err.code || err.cause?.code || '';
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('timeout') || msg.includes('timed out') || msg.includes('aborted');
}

function isTimeoutOrNetworkError(err) {
  if (isAmbiguousTimeoutOrReset(err)) return true;
  if (!err) return false;
  const code = err.code || err.cause?.code || '';
  if (['ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND'].includes(code)) return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('fetch failed');
}

/**
 * Sends a single email via Resend HTTPS API and classifies the result strictly into:
 * - ACCEPTED: provider returned HTTP 2xx with a message ID
 * - FAILED: definitive provider rejection (e.g. 400, 401, 403, 422, 429) — safe to retry/fallback
 * - UNKNOWN: timeout, network error, 504, or malformed 2xx response — outcome unknown, DO NOT duplicate
 */
export async function sendViaResend(
  { to, from, replyTo, subject, html, text, idempotencyKey },
  { apiKey, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {},
) {
  if (!apiKey || !from) {
    return {
      outcome: 'FAILED',
      provider: 'resend',
      messageId: null,
      errorCategory: 'NOT_CONFIGURED',
      errorMessage: 'Resend API key or sender address is not configured',
    };
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const toList = Array.isArray(to)
    ? to.map((addr) => String(addr).trim()).filter(Boolean)
    : String(to || '')
        .split(',')
        .map((addr) => addr.trim())
        .filter(Boolean);

  const body = {
    from,
    to: toList,
    subject: stripHeaderBreaks(subject, 250),
    html,
    text,
    ...(replyTo ? { reply_to: replyTo } : {}),
  };

  let res;
  try {
    res = await fetchImpl(RESEND_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const unknown = isTimeoutOrNetworkError(err);
    return {
      outcome: unknown ? 'UNKNOWN' : 'FAILED',
      provider: 'resend',
      messageId: null,
      errorCategory: unknown ? 'TIMEOUT_OR_NETWORK' : 'REQUEST_ERROR',
      errorMessage: err?.message || 'Resend request failed',
    };
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (res.ok) {
    if (data && typeof data.id === 'string' && data.id.trim()) {
      return {
        outcome: 'ACCEPTED',
        provider: 'resend',
        messageId: data.id.trim(),
        errorCategory: null,
        errorMessage: null,
      };
    }
    return {
      outcome: 'UNKNOWN',
      provider: 'resend',
      messageId: null,
      errorCategory: 'MALFORMED_PROVIDER_RESPONSE',
      errorMessage: `Resend returned HTTP ${res.status} without a message ID`,
    };
  }

  // 504 Gateway Timeout or 502/503 upstream edge failure can leave delivery state ambiguous
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    return {
      outcome: 'UNKNOWN',
      provider: 'resend',
      messageId: null,
      errorCategory: `HTTP_${res.status}`,
      errorMessage: data?.message || `Resend upstream status ${res.status}`,
    };
  }

  let errorCategory = 'PROVIDER_REJECTED';
  if (res.status === 401 || res.status === 403) errorCategory = 'AUTH_ERROR';
  else if (res.status === 429) errorCategory = 'RATE_LIMIT';
  else if (res.status >= 400 && res.status < 500) errorCategory = 'VALIDATION_REJECTED';

  return {
    outcome: 'FAILED',
    provider: 'resend',
    messageId: null,
    errorCategory,
    errorMessage: data?.message || data?.name || `Resend rejected request with HTTP ${res.status}`,
  };
}

/**
 * Sends a single email via optional SMTP fallback (only when explicitly enabled
 * and confirmed working).
 */
export async function sendViaSmtp(
  { to, from, replyTo, subject, html, text },
  { smtp, timeoutMs = DEFAULT_TIMEOUT_MS, nodemailerImpl = nodemailer } = {},
) {
  if (!smtp?.host || !smtp?.user || !smtp?.pass) {
    return {
      outcome: 'FAILED',
      provider: 'smtp',
      messageId: null,
      errorCategory: 'NOT_CONFIGURED',
      errorMessage: 'SMTP fallback is not configured',
    };
  }

  const transporter = nodemailerImpl.createTransport({
    host: smtp.host,
    port: smtp.port || 587,
    secure: Boolean(smtp.secure),
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  try {
    const info = await transporter.sendMail({
      from: from || smtp.user,
      to,
      replyTo,
      subject: stripHeaderBreaks(subject, 250),
      html,
      text,
    });
    return {
      outcome: 'ACCEPTED',
      provider: 'smtp',
      messageId: info?.messageId || null,
      errorCategory: null,
      errorMessage: null,
    };
  } catch (err) {
    if (err?.code === 'EAUTH' || err?.responseCode === 535) {
      return {
        outcome: 'FAILED',
        provider: 'smtp',
        messageId: null,
        errorCategory: 'SMTP_AUTH_ERROR',
        errorMessage: err.message || 'SMTP authentication unsuccessful',
      };
    }
    const unknown = isAmbiguousTimeoutOrReset(err);
    return {
      outcome: unknown ? 'UNKNOWN' : 'FAILED',
      provider: 'smtp',
      messageId: null,
      errorCategory: unknown ? 'SMTP_TIMEOUT_OR_NETWORK' : 'SMTP_ERROR',
      errorMessage: err?.message || 'SMTP send failed',
    };
  }
}

/**
 * Primary mail entry point used by checkout, contact, inquiry, and retry routes.
 * Uses SMTP as the primary provider and falls back to Resend when SMTP
 * definitively fails:
 * - If SMTP returns ACCEPTED, returns immediately.
 * - If SMTP returns UNKNOWN (timeout/reset after connect), does NOT fall back to Resend to avoid duplicates.
 * - If SMTP definitively fails (e.g. 535 auth error, connection refused) or is not configured, falls back to Resend.
 */
export async function sendEmail(
  { to, replyTo, subject, html, text, idempotencyKey },
  { env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch, nodemailerImpl = nodemailer } = {},
) {
  const config = getMailConfig(env);

  if (!config.hasSmtp && !config.hasResend) {
    return {
      outcome: 'FAILED',
      provider: 'none',
      messageId: null,
      errorCategory: 'EMAIL_NOT_CONFIGURED',
      errorMessage: 'Email transport is not configured on the server',
    };
  }

  let primaryResult = null;

  if (config.hasSmtp) {
    primaryResult = await sendViaSmtp(
      {
        to,
        from: config.fromEmail || config.smtp.user,
        replyTo,
        subject,
        html,
        text,
      },
      { smtp: config.smtp, timeoutMs, nodemailerImpl },
    );

    if (primaryResult.outcome === 'ACCEPTED' || primaryResult.outcome === 'UNKNOWN') {
      return primaryResult;
    }
  }

  // Only reached when SMTP definitively failed (e.g. 535 auth error) or SMTP isn't configured
  if (config.hasResend) {
    const fallbackResult = await sendViaResend(
      {
        to,
        from: config.fromEmail,
        replyTo,
        subject,
        html,
        text,
        idempotencyKey,
      },
      { apiKey: config.resendApiKey, timeoutMs, fetchImpl },
    );

    if (fallbackResult.outcome === 'ACCEPTED') {
      return fallbackResult;
    }

    return {
      ...fallbackResult,
      errorMessage: primaryResult
        ? `SMTP: ${primaryResult.errorMessage}; Resend fallback: ${fallbackResult.errorMessage}`
        : fallbackResult.errorMessage,
    };
  }

  return primaryResult;
}
