import { escapeHtml, logStructured, stripHeaderBreaks } from './security.js';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_TIMEOUT_MS = 6000;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

// In-memory OAuth access token cache keyed by `${tenantId}:${clientId}`
const graphTokenCache = new Map();
const inFlightTokenRequests = new Map();

export function _clearGraphTokenCacheForTests() {
  graphTokenCache.clear();
  inFlightTokenRequests.clear();
}

/**
 * Reads email configuration from server-side environment variables.
 * Primary: Microsoft Graph API (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_SENDER_EMAIL)
 * Fallback: Resend (RESEND_API_KEY + FROM_EMAIL / EMAIL_FROM / MS_SENDER_EMAIL)
 */
export function getMailConfig(env = process.env) {
  const msTenantId = (env.MS_TENANT_ID || '').trim();
  const msClientId = (env.MS_CLIENT_ID || '').trim();
  const msClientSecret = (env.MS_CLIENT_SECRET || '').trim();
  const msSenderEmail = (env.MS_SENDER_EMAIL || '').trim();

  const resendApiKey = (env.RESEND_API_KEY || '').trim();
  const fromEmail = (env.EMAIL_FROM || env.FROM_EMAIL || msSenderEmail || '').trim();
  const ownerEmail = (env.OWNER_EMAIL || env.TO_EMAIL || 'support@novaralabs.eu').trim();

  const hasGraph = Boolean(msTenantId && msClientId && msClientSecret && msSenderEmail);
  const hasResend = Boolean(resendApiKey && fromEmail);

  return {
    graph: {
      tenantId: msTenantId,
      clientId: msClientId,
      clientSecret: msClientSecret,
      senderEmail: msSenderEmail,
    },
    resendApiKey,
    fromEmail,
    ownerEmail,
    hasGraph,
    hasResend,
  };
}

function normalizeRecipients(to) {
  return Array.isArray(to)
    ? to.map((addr) => String(addr).trim()).filter(Boolean)
    : String(to || '')
        .split(',')
        .map((addr) => addr.trim())
        .filter(Boolean);
}

function isAmbiguousTimeoutOrReset(err) {
  if (!err) return false;
  const name = err.name || '';
  const code = err.code || err.cause?.code || '';
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  if (
    [
      'ETIMEDOUT',
      'ESOCKETTIMEDOUT',
      'ECONNRESET',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_BODY_TIMEOUT',
    ].includes(code)
  ) {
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

function isPreSendConnectRefused(err) {
  if (!err) return false;
  const code = err.code || err.cause?.code || '';
  return ['ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND'].includes(code);
}

/**
 * Acquires and caches a Microsoft Graph OAuth 2.0 access token using Client Credentials Flow.
 * Never logs secrets or access tokens.
 */
export async function getGraphAccessToken(
  graphConfig,
  { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch, forceRefresh = false } = {},
) {
  const { tenantId, clientId, clientSecret } = graphConfig || {};
  if (!tenantId || !clientId || !clientSecret) {
    return {
      ok: false,
      errorCategory: 'GRAPH_NOT_CONFIGURED',
      errorMessage: 'Microsoft Graph credentials are not configured',
      httpStatus: null,
      graphErrorCode: null,
    };
  }

  const cacheKey = `${tenantId}:${clientId}`;
  const now = Date.now();

  if (!forceRefresh) {
    const cached = graphTokenCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now) {
      return { ok: true, accessToken: cached.accessToken, fromCache: true };
    }
  } else {
    graphTokenCache.delete(cacheKey);
  }

  if (inFlightTokenRequests.has(cacheKey)) {
    return inFlightTokenRequests.get(cacheKey);
  }

  const tokenPromise = (async () => {
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
    const formBody = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'https://graph.microsoft.com/.default',
    });

    const startedAt = Date.now();
    let res;
    try {
      res = await fetchImpl(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody.toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const elapsedMs = Date.now() - startedAt;
      const isTimeout = isAmbiguousTimeoutOrReset(err);
      const errorCategory = isTimeout ? 'GRAPH_AUTH_TIMEOUT' : 'GRAPH_AUTH_NETWORK_ERROR';
      logStructured('warn', {
        stage: 'graph_oauth_failed',
        errorCategory,
        elapsedMs,
        code: err?.code || err?.cause?.code || null,
        message: err?.message || 'OAuth token request failed',
      });
      return {
        ok: false,
        errorCategory,
        errorMessage: `[oauth elapsed=${elapsedMs}ms] ${err?.message || 'OAuth token request failed'}`,
        httpStatus: null,
        graphErrorCode: null,
      };
    }

    const elapsedMs = Date.now() - startedAt;
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.ok && data && typeof data.access_token === 'string' && data.access_token.trim()) {
      const expiresInSec = Number(data.expires_in) || 3600;
      const ttlMs = Math.max(5_000, expiresInSec * 1000 - TOKEN_REFRESH_BUFFER_MS);
      graphTokenCache.set(cacheKey, {
        accessToken: data.access_token.trim(),
        expiresAtMs: Date.now() + ttlMs,
      });
      return { ok: true, accessToken: data.access_token.trim(), fromCache: false };
    }

    const oauthCode = data?.error || null;
    const oauthDesc = data?.error_description || `OAuth token endpoint returned HTTP ${res.status}`;
    let errorCategory = 'GRAPH_AUTH_ERROR';
    if (oauthCode === 'invalid_client' || oauthCode === 'unauthorized_client' || res.status === 401) {
      errorCategory = 'GRAPH_INVALID_CREDENTIALS';
    } else if (res.status === 429) {
      errorCategory = 'GRAPH_AUTH_RATE_LIMIT';
    } else if (res.status >= 500) {
      errorCategory = 'GRAPH_AUTH_SERVER_ERROR';
    } else if (res.ok) {
      errorCategory = 'GRAPH_AUTH_MALFORMED';
    }

    logStructured('warn', {
      stage: 'graph_oauth_failed',
      errorCategory,
      httpStatus: res.status,
      oauthCode,
      elapsedMs,
    });

    return {
      ok: false,
      errorCategory,
      errorMessage: `[oauth status=${res.status}${oauthCode ? ` code=${oauthCode}` : ''} elapsed=${elapsedMs}ms] ${String(oauthDesc).slice(0, 300)}`,
      httpStatus: res.status,
      graphErrorCode: oauthCode,
    };
  })();

  inFlightTokenRequests.set(cacheKey, tokenPromise);
  try {
    return await tokenPromise;
  } finally {
    inFlightTokenRequests.delete(cacheKey);
  }
}

/**
 * Sends a single email via Microsoft Graph API (/users/{sender}/sendMail).
 * Classifies outcomes strictly:
 * - ACCEPTED: HTTP 202 (or 2xx) from Graph API
 * - FAILED: OAuth error or definitive Graph rejection (400/401/403/404/429/500 with JSON error, DNS/connect refused)
 * - UNKNOWN: Timeout, network reset after request dispatch, or 502/503/504 gateway ambiguity (never triggers Resend fallback)
 */
export async function sendViaGraph(
  { to, replyTo, subject, html, text },
  { graph, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {},
) {
  if (!graph?.tenantId || !graph?.clientId || !graph?.clientSecret || !graph?.senderEmail) {
    return {
      outcome: 'FAILED',
      provider: 'microsoft_graph',
      messageId: null,
      errorCategory: 'GRAPH_NOT_CONFIGURED',
      errorMessage: 'Microsoft Graph API is not configured',
    };
  }

  const toList = normalizeRecipients(to);
  if (toList.length === 0) {
    return {
      outcome: 'FAILED',
      provider: 'microsoft_graph',
      messageId: null,
      errorCategory: 'GRAPH_VALIDATION_ERROR',
      errorMessage: 'No valid recipient addresses provided',
    };
  }

  let tokenResult = await getGraphAccessToken(graph, { timeoutMs, fetchImpl });
  if (!tokenResult.ok) {
    return {
      outcome: 'FAILED',
      provider: 'microsoft_graph',
      messageId: null,
      errorCategory: tokenResult.errorCategory,
      errorMessage: tokenResult.errorMessage,
    };
  }

  const sendUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(graph.senderEmail)}/sendMail`;
  const messagePayload = {
    message: {
      subject: stripHeaderBreaks(subject, 250),
      body: html
        ? { contentType: 'HTML', content: html }
        : { contentType: 'Text', content: text || '' },
      toRecipients: toList.map((address) => ({ emailAddress: { address } })),
      ...(replyTo
        ? {
            replyTo: normalizeRecipients(replyTo).map((address) => ({
              emailAddress: { address },
            })),
          }
        : {}),
    },
    saveToSentItems: true,
  };

  const executeSend = async (accessToken) => {
    const startedAt = Date.now();
    try {
      const res = await fetchImpl(sendUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messagePayload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { res, elapsedMs: Date.now() - startedAt, err: null };
    } catch (err) {
      return { res: null, elapsedMs: Date.now() - startedAt, err };
    }
  };

  let attempt = await executeSend(tokenResult.accessToken);

  // If a cached token was rejected with 401, clear cache and refresh once before failing over
  if (attempt.res && attempt.res.status === 401 && tokenResult.fromCache) {
    tokenResult = await getGraphAccessToken(graph, { timeoutMs, fetchImpl, forceRefresh: true });
    if (!tokenResult.ok) {
      return {
        outcome: 'FAILED',
        provider: 'microsoft_graph',
        messageId: null,
        errorCategory: tokenResult.errorCategory,
        errorMessage: tokenResult.errorMessage,
      };
    }
    attempt = await executeSend(tokenResult.accessToken);
  }

  if (attempt.err) {
    const err = attempt.err;
    const preSend = isPreSendConnectRefused(err);
    const ambiguous = !preSend && isAmbiguousTimeoutOrReset(err);
    const outcome = ambiguous ? 'UNKNOWN' : 'FAILED';
    const errorCategory = ambiguous ? 'GRAPH_TIMEOUT_OR_NETWORK' : 'GRAPH_CONNECT_FAILED';
    const errorMessage = `[graph sender=${graph.senderEmail} elapsed=${attempt.elapsedMs}ms code=${err?.code || err?.name || 'ERR'}] ${err?.message || 'Graph request failed'}`;

    logStructured('warn', {
      stage: 'graph_attempt_failed',
      outcome,
      errorCategory,
      elapsedMs: attempt.elapsedMs,
      code: err?.code || err?.cause?.code || err?.name || null,
      message: err?.message || 'Graph request failed',
    });

    return {
      outcome,
      provider: 'microsoft_graph',
      messageId: null,
      errorCategory,
      errorMessage,
    };
  }

  const { res, elapsedMs } = attempt;
  const requestId = res.headers?.get?.('request-id') || res.headers?.get?.('x-ms-request-id') || null;
  const retryAfterRaw = res.headers?.get?.('retry-after') || null;
  const retryAfterSeconds = retryAfterRaw && Number.isFinite(Number(retryAfterRaw)) ? Number(retryAfterRaw) : null;

  // Graph sendMail returns 202 Accepted on success
  if (res.status === 202 || res.ok) {
    return {
      outcome: 'ACCEPTED',
      provider: 'microsoft_graph',
      messageId: requestId,
      errorCategory: null,
      errorMessage: null,
    };
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  const graphErrorCode = data?.error?.code || null;
  const graphErrorMessage = data?.error?.message || `Microsoft Graph returned HTTP ${res.status}`;

  // 502/503/504 gateway errors leave delivery outcome ambiguous
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    const errorMessage = `[graph status=${res.status}${graphErrorCode ? ` code=${graphErrorCode}` : ''} elapsed=${elapsedMs}ms] ${graphErrorMessage}`;
    logStructured('warn', {
      stage: 'graph_attempt_failed',
      outcome: 'UNKNOWN',
      errorCategory: `GRAPH_HTTP_${res.status}`,
      httpStatus: res.status,
      graphErrorCode,
      requestId,
      elapsedMs,
    });
    return {
      outcome: 'UNKNOWN',
      provider: 'microsoft_graph',
      messageId: null,
      errorCategory: `GRAPH_HTTP_${res.status}`,
      errorMessage,
    };
  }

  let errorCategory = 'GRAPH_PROVIDER_REJECTED';
  if (res.status === 400) errorCategory = 'GRAPH_VALIDATION_ERROR';
  else if (res.status === 401) errorCategory = 'GRAPH_UNAUTHORIZED';
  else if (res.status === 403) errorCategory = 'GRAPH_FORBIDDEN_OR_PERMISSION';
  else if (res.status === 404) errorCategory = 'GRAPH_MAILBOX_NOT_FOUND';
  else if (res.status === 429) errorCategory = 'GRAPH_RATE_LIMIT';
  else if (res.status >= 500) errorCategory = 'GRAPH_SERVER_ERROR';

  const errorMessage = `[graph status=${res.status}${graphErrorCode ? ` code=${graphErrorCode}` : ''}${retryAfterSeconds != null ? ` retryAfter=${retryAfterSeconds}s` : ''} elapsed=${elapsedMs}ms] ${String(graphErrorMessage).slice(0, 300)}`;

  logStructured('warn', {
    stage: 'graph_attempt_failed',
    outcome: 'FAILED',
    errorCategory,
    httpStatus: res.status,
    graphErrorCode,
    retryAfterSeconds,
    requestId,
    elapsedMs,
  });

  return {
    outcome: 'FAILED',
    provider: 'microsoft_graph',
    messageId: null,
    errorCategory,
    errorMessage,
    retryAfterSeconds,
  };
}

/**
 * Sends a single email via Resend HTTPS API and classifies the result strictly into:
 * - ACCEPTED: provider returned HTTP 2xx with a message ID
 * - FAILED: definitive provider rejection (e.g. 400, 401, 403, 422, 429) — safe to retry
 * - UNKNOWN: timeout, network error, 502/503/504, or malformed 2xx response — outcome unknown, DO NOT duplicate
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

  const toList = normalizeRecipients(to);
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
 * Primary mail entry point used by checkout, contact, inquiry, and retry routes.
 * Flow: Microsoft Graph API (primary) -> Resend (fallback).
 * - If Graph returns ACCEPTED (202), returns immediately.
 * - If Graph returns UNKNOWN (timeout/network reset/502-504), does NOT fall back to Resend to avoid duplicates.
 * - If Graph definitively fails (OAuth error, 400/401/403/404/429/500, connect refused) or is not configured, falls back to Resend.
 */
export async function sendEmail(
  { to, replyTo, subject, html, text, idempotencyKey },
  { env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {},
) {
  const config = getMailConfig(env);

  if (!config.hasGraph && !config.hasResend) {
    return {
      outcome: 'FAILED',
      provider: 'none',
      messageId: null,
      errorCategory: 'EMAIL_NOT_CONFIGURED',
      errorMessage: 'Email transport is not configured on the server',
    };
  }

  let primaryResult = null;

  if (config.hasGraph) {
    primaryResult = await sendViaGraph(
      { to, replyTo, subject, html, text },
      { graph: config.graph, timeoutMs, fetchImpl },
    );

    if (primaryResult.outcome === 'ACCEPTED' || primaryResult.outcome === 'UNKNOWN') {
      return primaryResult;
    }
  }

  // Only reached when Microsoft Graph definitively failed or is not configured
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
        primaryProvider: primaryResult ? 'microsoft_graph' : null,
        primaryErrorCategory: primaryResult?.errorCategory || null,
        primaryErrorMessage: primaryResult?.errorMessage || null,
      };
    }

    return {
      ...fallbackResult,
      errorMessage: primaryResult
        ? `Microsoft Graph: ${primaryResult.errorMessage}; Resend fallback: ${fallbackResult.errorMessage}`
        : fallbackResult.errorMessage,
    };
  }

  return primaryResult;
}

/**
 * Notifies support@novaralabs.eu via Resend whenever primary Microsoft Graph API
 * fails and the Resend fallback was used to deliver an email.
 */
export async function sendGraphDownAlert(
  { orderId, context, primaryErrorCategory, primaryErrorMessage },
  { env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {},
) {
  const config = getMailConfig(env);
  if (!config.hasResend) {
    return { outcome: 'FAILED', reason: 'Resend not configured for Microsoft Graph alert' };
  }

  const supportAddr = 'support@novaralabs.eu';
  const configuredOwner = normalizeRecipients(config.ownerEmail);
  const recipients = Array.from(new Set([supportAddr, ...configuredOwner]));

  const ref = orderId ? `Order ${orderId}` : context || 'Website Email';
  const subject = stripHeaderBreaks(`[Alert] Microsoft Graph API failed — Resend fallback used (${ref})`, 200);
  const category = primaryErrorCategory || 'GRAPH_ERROR';
  const details = primaryErrorMessage || 'Primary Microsoft Graph API call failed';

  const text = [
    'Primary Microsoft Graph API email delivery failed.',
    '',
    `Context: ${ref}`,
    `Graph Error Category: ${category}`,
    `Graph Error Details: ${details}`,
    '',
    'Action Taken: We automatically used the Resend fallback so the email(s) were delivered.',
    'Please contact the developer to inspect Microsoft Entra / Graph API configuration.',
  ].join('\n');

  const html = `
    <div style="font-family: Inter, -apple-system, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #1a1a1a;">
      <h2 style="margin: 0 0 12px; color: #dc2626;">Microsoft Graph API Failed — Resend Fallback Used</h2>
      <p style="font-size: 14px; line-height: 1.6;">
        Primary Microsoft Graph API email delivery failed while sending emails for <strong>${escapeHtml(ref)}</strong>.
        The system automatically fell back to <strong>Resend</strong> so the email(s) were delivered.
      </p>
      <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px; font-size: 13px; margin: 16px 0;">
        <div><strong>Error Category:</strong> ${escapeHtml(category)}</div>
        <div style="margin-top: 6px;"><strong>Details:</strong> ${escapeHtml(details)}</div>
      </div>
      <p style="font-size: 14px; line-height: 1.6;">
        Please contact the developer to inspect the Microsoft Entra App Registration, permissions, or token configuration.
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
      idempotencyKey: orderId ? `graph-down-${orderId}` : undefined,
    },
    { apiKey: config.resendApiKey, timeoutMs, fetchImpl },
  );
}
