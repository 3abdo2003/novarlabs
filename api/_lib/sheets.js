const DEFAULT_SHEETS_TIMEOUT_MS = 7000;

/**
 * Reads Google Apps Script Web App configuration from server-side env vars.
 */
export function getSheetsConfig(env = process.env) {
  const url = (env.GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
  const secret = (env.GOOGLE_SHEETS_SECRET || '').trim();
  return {
    url,
    secret,
    configured: Boolean(url && secret),
  };
}

/**
 * Calls the Google Apps Script Web App with shared-secret authentication
 * in the JSON POST body (GAS doPost does not expose custom HTTP headers).
 */
export async function callSheetsAction(
  action,
  payload = {},
  { env = process.env, fetchImpl = fetch, timeoutMs = DEFAULT_SHEETS_TIMEOUT_MS } = {},
) {
  const { url, secret, configured } = getSheetsConfig(env);
  if (!configured) {
    const err = new Error('Google Sheets integration is not configured on the server');
    err.code = 'SHEETS_NOT_CONFIGURED';
    throw err;
  }

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret,
        action,
        ...payload,
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const wrapped = new Error(`Google Sheets request failed: ${err?.message || 'network/timeout'}`);
    wrapped.code = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'SHEETS_TIMEOUT' : 'SHEETS_NETWORK_ERROR';
    throw wrapped;
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok || !data || data.ok !== true) {
    const message = data?.error || `Google Sheets returned HTTP ${res.status}`;
    const err = new Error(message);
    err.code = data?.code || `SHEETS_HTTP_${res.status}`;
    throw err;
  }

  return data;
}

export function createOrGetOrder(orderPayload, options) {
  return callSheetsAction('createOrGetOrder', { order: orderPayload }, options);
}

export function updateEmailStatus(updatePayload, options) {
  return callSheetsAction('updateEmailStatus', updatePayload, options);
}

export function claimPendingRetries(claimPayload, options) {
  return callSheetsAction('claimPendingRetries', claimPayload, options);
}

export function recordEmailEvent(eventPayload, options) {
  return callSheetsAction('recordEmailEvent', eventPayload, options);
}
