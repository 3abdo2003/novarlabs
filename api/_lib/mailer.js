import nodemailer from 'nodemailer';
import { escapeHtml, logStructured, stripHeaderBreaks } from './security.js';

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
  const smtpSecureRaw = String(env.EMAIL_SECURE || env.SMTP_SECURE || 'false') === 'true';
  // Port 465 uses implicit TLS; port 587 uses STARTTLS (secure: false).
  // Auto-correcting avoids TLS hangs if SMTP_SECURE=true was paired with port 587.
  const smtpSecure = smtpPort === 465 ? true : smtpPort === 587 ? false : smtpSecureRaw;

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

const PRE_DATA_SMTP_COMMANDS = new Set([
  'CONN',
  'EHLO',
  'HELO',
  'STARTTLS',
  'AUTH',
  'AUTH LOGIN',
  'AUTH PLAIN',
  'AUTH CRAM-MD5',
  'AUTH XOAUTH2',
  'MAIL FROM',
  'RCPT TO',
]);

function isPreDataSmtpFailure(err) {
  const cmd = err?.command ? String(err.command).toUpperCase().trim() : '';
  if (cmd && PRE_DATA_SMTP_COMMANDS.has(cmd)) return true;
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('connection timeout') ||
    msg.includes('greeting never received') ||
    msg.includes('invalid login') ||
    msg.includes('authentication unsuccessful')
  );
}

/**
 * Sends a single email via SMTP (primary transport).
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
      errorMessage: 'SMTP is not configured',
    };
  }

  const port = smtp.port || 587;
  const secure = port === 465 ? true : port === 587 ? false : Boolean(smtp.secure);
  const requireTLS = port === 587;
  const connectTimeout = Math.min(timeoutMs, 3500);

  const transporter = nodemailerImpl.createTransport({
    host: smtp.host,
    port,
    secure,
    ...(requireTLS ? { requireTLS: true } : {}),
    connectionTimeout: connectTimeout,
    greetingTimeout: connectTimeout,
    socketTimeout: timeoutMs,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  const startedAt = Date.now();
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
    const elapsedMs = Date.now() - startedAt;
    const diagnostics = {
      host: smtp.host,
      port,
      secure,
      requireTLS,
      elapsedMs,
      code: err?.code || null,
      command: err?.command || null,
      responseCode: err?.responseCode ?? null,
      response: err?.response ? String(err.response).slice(0, 300) : null,
      causeCode: err?.cause?.code || err?.errno || null,
      syscall: err?.syscall || null,
      remoteAddress: err?.address || null,
      remotePort: err?.port ?? null,
      rawMessage: err?.message ? String(err.message).slice(0, 300) : 'Unknown SMTP error',
    };

    const diagTags = [
      `host=${diagnostics.host}:${diagnostics.port}`,
      `secure=${diagnostics.secure}`,
      diagnostics.command ? `cmd=${diagnostics.command}` : null,
      diagnostics.code ? `code=${diagnostics.code}` : null,
      diagnostics.responseCode != null ? `smtpCode=${diagnostics.responseCode}` : null,
      diagnostics.causeCode && diagnostics.causeCode !== diagnostics.code ? `cause=${diagnostics.causeCode}` : null,
      `elapsed=${diagnostics.elapsedMs}ms`,
    ]
      .filter(Boolean)
      .join(' ');

    const detailedError = `[${diagTags}] ${diagnostics.response || diagnostics.rawMessage}`;

    let outcome = 'FAILED';
    let errorCategory = 'SMTP_ERROR';

    if (err?.code === 'EAUTH' || err?.responseCode === 535) {
      outcome = 'FAILED';
      errorCategory = 'SMTP_AUTH_ERROR';
    } else if (isPreDataSmtpFailure(err)) {
      outcome = 'FAILED';
      errorCategory = isAmbiguousTimeoutOrReset(err) ? 'SMTP_CONNECT_TIMEOUT' : 'SMTP_PRE_DATA_ERROR';
    } else if (isAmbiguousTimeoutOrReset(err)) {
      outcome = 'UNKNOWN';
      errorCategory = 'SMTP_TIMEOUT_OR_NETWORK';
    }

    logStructured('warn', {
      stage: 'smtp_attempt_failed',
      outcome,
      errorCategory,
      smtp: diagnostics,
    });

    return {
      outcome,
      provider: 'smtp',
      messageId: null,
      errorCategory,
      errorMessage: detailedError,
      diagnostics,
    };
  }
}

/**
 * Primary mail entry point used by checkout, contact, inquiry, and retry routes.
 * Uses SMTP as the primary provider and falls back to Resend when SMTP
 * definitively fails before message acceptance:
 * - If SMTP returns ACCEPTED, returns immediately.
 * - If SMTP returns UNKNOWN (timeout/reset during DATA), does NOT fall back to Resend to avoid duplicates.
 * - If SMTP definitively fails (535 auth, connect/greeting timeout, refused) or is not configured, falls back to Resend.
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

  // Only reached when SMTP definitively failed (e.g. 535 auth, connect timeout) or SMTP isn't configured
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
      return {
        ...fallbackResult,
        usedFallback: Boolean(primaryResult),
        primaryProvider: primaryResult ? 'smtp' : null,
        primaryErrorCategory: primaryResult?.errorCategory || null,
        primaryErrorMessage: primaryResult?.errorMessage || null,
      };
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

/**
 * Notifies support@novaralabs.eu via Resend whenever primary SMTP fails and
 * the Resend fallback was used to deliver an email.
 */
export async function sendSmtpDownAlert(
  { orderId, context, primaryErrorCategory, primaryErrorMessage },
  { env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {},
) {
  const config = getMailConfig(env);
  if (!config.hasResend) {
    return { outcome: 'FAILED', reason: 'Resend not configured for SMTP-down alert' };
  }

  const supportAddr = 'support@novaralabs.eu';
  const configuredOwner = String(config.ownerEmail || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const recipients = Array.from(new Set([supportAddr, ...configuredOwner]));

  const ref = orderId ? `Order ${orderId}` : context || 'Website Email';
  const subject = stripHeaderBreaks(`[Alert] SMTP is down — Resend fallback used (${ref})`, 200);
  const category = primaryErrorCategory || 'SMTP_ERROR';
  const details = primaryErrorMessage || 'Primary SMTP failed';

  const text = [
    'Primary SMTP is down or rejecting requests.',
    '',
    `Context: ${ref}`,
    `SMTP Error Category: ${category}`,
    `SMTP Error Details: ${details}`,
    '',
    'Action Taken: We automatically used the Resend fallback so the email(s) were delivered.',
    'Please contact the developer to inspect and fix the SMTP configuration.',
  ].join('\n');

  const html = `
    <div style="font-family: Inter, -apple-system, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #1a1a1a;">
      <h2 style="margin: 0 0 12px; color: #dc2626;">SMTP Is Down — Resend Fallback Used</h2>
      <p style="font-size: 14px; line-height: 1.6;">
        Primary SMTP failed while sending emails for <strong>${escapeHtml(ref)}</strong>.
        The system automatically fell back to <strong>Resend</strong> so the email(s) were delivered.
      </p>
      <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px; font-size: 13px; margin: 16px 0;">
        <div><strong>Error Category:</strong> ${escapeHtml(category)}</div>
        <div style="margin-top: 6px;"><strong>Details:</strong> ${escapeHtml(details)}</div>
      </div>
      <p style="font-size: 14px; line-height: 1.6;">
        Please contact the developer to inspect and fix the SMTP configuration.
      </p>
    </div>
  `;

  return sendViaResend(
    {
      to: recipients,
      from: config.fromEmail,
      subject,
      html,
      text,
      idempotencyKey: orderId ? `smtp-down-${orderId}` : undefined,
    },
    { apiKey: config.resendApiKey, timeoutMs, fetchImpl },
  );
}
