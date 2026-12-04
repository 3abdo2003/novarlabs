import crypto from 'node:crypto';
import { recordEmailEvent } from '../_lib/sheets.js';
import { logStructured, safeEqual } from '../_lib/security.js';

// Disable Vercel's automatic JSON body parser so Svix HMAC signature verification
// runs against the exact raw request bytes.
export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_WEBHOOK_AGE_SECONDS = 300;

async function readRawBody(req) {
  if (typeof req.rawBody === 'string') return req.rawBody;
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody.toString('utf8');
  if (typeof req.body === 'string') return req.body;

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks).toString('utf8');
  }
  if (req.body && typeof req.body === 'object') {
    return JSON.stringify(req.body);
  }
  return '';
}

export function verifySvixSignature({ rawBody, headers, secret, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const svixId = headers['svix-id'] || headers['Svix-Id'] || '';
  const svixTimestamp = headers['svix-timestamp'] || headers['Svix-Timestamp'] || '';
  const svixSignature = headers['svix-signature'] || headers['Svix-Signature'] || '';

  if (!svixId || !svixTimestamp || !svixSignature || !secret) {
    return { ok: false, error: 'Missing Svix verification headers or secret' };
  }

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum) || Math.abs(nowSeconds - tsNum) > MAX_WEBHOOK_AGE_SECONDS) {
    return { ok: false, error: 'Webhook timestamp outside tolerance window' };
  }

  const rawSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  const keyBytes = Buffer.from(rawSecret, 'base64');
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expectedSig = crypto.createHmac('sha256', keyBytes).update(signedContent).digest('base64');

  const candidates = String(svixSignature)
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const part of candidates) {
    const [version, sig] = part.split(',');
    if (version === 'v1' && sig && safeEqual(sig, expectedSig)) {
      return { ok: true };
    }
  }

  return { ok: false, error: 'Invalid webhook signature' };
}

function mapResendEventType(eventType) {
  switch (eventType) {
    case 'email.delivered':
      return 'Delivered';
    case 'email.bounced':
    case 'email.complained':
      return 'Bounced';
    case 'email.failed':
      return 'Failed';
    case 'email.sent':
    case 'email.delivery_delayed':
      return 'Accepted';
    default:
      return '';
  }
}

export function createResendWebhookHandler(deps = {}) {
  const recordEventFn = deps.recordEmailEvent || recordEmailEvent;
  const getEnv = deps.getEnv || (() => process.env);

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const env = getEnv();
    const webhookSecret = (env.RESEND_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      return res.status(500).json({ ok: false, error: 'RESEND_WEBHOOK_SECRET is not configured' });
    }

    const rawBody = await readRawBody(req);
    const verification = verifySvixSignature({
      rawBody,
      headers: req.headers || {},
      secret: webhookSecret,
      nowSeconds: deps.nowSeconds,
    });

    if (!verification.ok) {
      logStructured('warn', {
        stage: 'resend_webhook_auth',
        errorCategory: 'INVALID_WEBHOOK_SIGNATURE',
        message: verification.error,
      });
      return res.status(401).json({ ok: false, error: verification.error });
    }

    let event;
    try {
      event = JSON.parse(rawBody);
    } catch {
      return res.status(400).json({ ok: false, error: 'Invalid JSON payload' });
    }

    const eventType = String(event?.type || '');
    const messageId = String(event?.data?.email_id || event?.data?.id || '').trim();
    const mappedStatus = mapResendEventType(eventType);

    if (!messageId || !eventType) {
      return res.status(400).json({ ok: false, error: 'Missing email_id or event type' });
    }

    const details =
      event?.data?.bounce?.message ||
      event?.data?.failed?.reason ||
      eventType;

    try {
      const result = await recordEventFn(
        {
          messageId,
          eventType,
          mappedStatus,
          details,
        },
        { env, fetchImpl: deps.fetchImpl },
      );

      logStructured('info', {
        orderId: result?.orderId || null,
        stage: 'resend_webhook',
        eventType,
        mappedStatus,
        matched: Boolean(result?.matched),
      });

      return res.status(200).json({ ok: true, matched: Boolean(result?.matched) });
    } catch (err) {
      logStructured('error', {
        stage: 'resend_webhook_sheets',
        errorCategory: err?.code || 'SHEETS_ERROR',
        message: err?.message,
      });
      return res.status(502).json({ ok: false, error: 'Failed to record webhook event' });
    }
  };
}

export default createResendWebhookHandler();
