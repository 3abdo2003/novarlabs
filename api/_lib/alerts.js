import { logStructured } from './security.js';

/**
 * Sends a non-PII operational alert to an independent webhook (e.g. Slack/Discord/Telegram)
 * when persistent storage fails or an order exhausts retries / enters UNKNOWN state.
 * Never throws so monitoring issues cannot disrupt checkout or retry flows.
 */
export async function sendOperationalAlert(
  { title, orderId, stage, errorCategory, message },
  { env = process.env, fetchImpl = fetch, timeoutMs = 3000 } = {},
) {
  const webhookUrl = env.ALERT_WEBHOOK_URL;
  if (!webhookUrl) return { sent: false, reason: 'ALERT_WEBHOOK_URL not configured' };

  const text = [
    `[Novara Labs Alert] ${title}`,
    orderId ? `Order ID: ${orderId}` : null,
    stage ? `Stage: ${stage}` : null,
    errorCategory ? `Category: ${errorCategory}` : null,
    message ? `Details: ${message}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Compatible with Slack ("text") and Discord ("content")
      body: JSON.stringify({ text, content: text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    logStructured('warn', {
      orderId: orderId || null,
      stage: 'operational_alert',
      errorCategory: 'ALERT_DELIVERY_FAILED',
      message: err?.message || 'Alert request failed',
    });
    return { sent: false, reason: err?.message || 'Alert request failed' };
  }
}
