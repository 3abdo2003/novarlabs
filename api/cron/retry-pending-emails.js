import { getMailConfig, sendEmail, sendSmtpDownAlert } from '../_lib/mailer.js';
import { claimPendingRetries, updateEmailStatus } from '../_lib/sheets.js';
import { buildOrderEmails } from '../_lib/templates.js';
import { sendOperationalAlert } from '../_lib/alerts.js';
import { extractBearerToken, logStructured, safeEqual, safeStr } from '../_lib/security.js';

const DEFAULT_BACKOFF_MINUTES = [1, 2, 3, 4, 10];
const DEFAULT_BATCH_LIMIT = 5;
const DEFAULT_LEASE_SECONDS = 120;

export function createRetryPendingEmailsHandler(deps = {}) {
  const claimRetriesFn = deps.claimPendingRetries || claimPendingRetries;
  const updateStatusFn = deps.updateEmailStatus || updateEmailStatus;
  const sendEmailFn = deps.sendEmail || sendEmail;
  const sendSmtpDownAlertFn = deps.sendSmtpDownAlert || sendSmtpDownAlert;
  const alertFn = deps.sendOperationalAlert || sendOperationalAlert;
  const getEnv = deps.getEnv || (() => process.env);

  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const env = getEnv();
    const cronSecret = (env.CRON_SECRET || '').trim();
    if (!cronSecret) {
      return res.status(500).json({ ok: false, error: 'CRON_SECRET is not configured' });
    }

    const bearer = extractBearerToken(req);
    if (!bearer || !safeEqual(bearer, cronSecret)) {
      logStructured('warn', {
        stage: 'retry_auth',
        errorCategory: 'UNAUTHORIZED_RETRY_REQUEST',
      });
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }

    const body = req.method === 'POST' && req.body && typeof req.body === 'object' ? req.body : {};
    const force = Boolean(body.force);
    const forceOrderId = safeStr(body.orderId, 64);
    const forceTarget = ['owner', 'customer', 'both'].includes(body.target) ? body.target : 'both';

    if (force && !forceOrderId) {
      return res.status(400).json({ ok: false, error: 'orderId is required when force=true' });
    }

    const maxAttempts = Math.max(1, Number(env.MAX_EMAIL_ATTEMPTS || 5) || 5);
    const mailConfig = getMailConfig(env);

    // Step 1: Atomically claim due notifications inside Apps Script LockService
    let claimResult;
    try {
      claimResult = await claimRetriesFn(
        {
          maxAttempts,
          batchLimit: DEFAULT_BATCH_LIMIT,
          leaseSeconds: DEFAULT_LEASE_SECONDS,
          backoffMinutes: DEFAULT_BACKOFF_MINUTES,
          force,
          forceOrderId,
          forceTarget,
        },
        { env, fetchImpl: deps.fetchImpl },
      );
    } catch (err) {
      logStructured('error', {
        stage: 'retry_claim',
        errorCategory: err?.code || 'SHEETS_ERROR',
        message: err?.message,
      });
      return res.status(502).json({ ok: false, error: 'Failed to claim pending retries from Google Sheets' });
    }

    const claimed = Array.isArray(claimResult.claimed) ? claimResult.claimed : [];
    const exhausted = Array.isArray(claimResult.exhausted) ? claimResult.exhausted : [];

    for (const item of exhausted) {
      logStructured('error', {
        orderId: item.orderId,
        stage: 'retry_exhausted',
        retryAttempt: item.attempts,
        errorCategory: 'MAX_RETRIES_REACHED',
      });
      await alertFn(
        {
          title: `Order ${item.orderId} requires manual email recovery`,
          orderId: item.orderId,
          stage: 'retry_exhausted',
          errorCategory: 'MAX_RETRIES_REACHED',
          message: `Target "${item.target}" reached max attempts (${maxAttempts}) and was marked Manual Review.`,
        },
        { env, fetchImpl: deps.fetchImpl },
      );
    }

    const processed = [];

    for (const entry of claimed) {
      const { order, targets } = entry;
      const emails = buildOrderEmails(order);
      const statusUpdate = { orderId: order.orderId };

      let fallbackTrigger = null;
      for (const t of targets) {
        const isOwner = t.target === 'owner';
        const mailPayload = isOwner
          ? {
              to: mailConfig.ownerEmail,
              replyTo: order.customer.email,
              subject: emails.owner.subject,
              html: emails.owner.html,
              text: emails.owner.text,
              idempotencyKey: `${order.orderId}-owner-${t.attempt}`,
            }
          : {
              to: order.customer.email,
              replyTo: mailConfig.ownerEmail,
              subject: emails.customer.subject,
              html: emails.customer.html,
              text: emails.customer.text,
              idempotencyKey: `${order.orderId}-customer-${t.attempt}`,
            };

        const result = await sendEmailFn(mailPayload, {
          env,
          fetchImpl: deps.fetchImpl,
          nodemailerImpl: deps.nodemailerImpl,
        });
        if (result?.usedFallback && !fallbackTrigger) {
          fallbackTrigger = result;
        }

        let mappedStatus = 'Failed';
        if (result.outcome === 'ACCEPTED') {
          mappedStatus = 'Accepted';
        } else if (result.outcome === 'UNKNOWN') {
          mappedStatus = 'Unknown';
        } else if (!force && t.attempt >= maxAttempts) {
          mappedStatus = 'Manual Review';
        }

        statusUpdate[t.target] = {
          status: mappedStatus,
          messageId: result.messageId || '',
          attempts: t.attempt,
          provider: result.provider,
          error: result.errorMessage || '',
        };

        logStructured(mappedStatus === 'Accepted' ? 'info' : 'warn', {
          orderId: order.orderId,
          stage: force ? 'manual_recovery' : 'scheduled_retry',
          retryAttempt: t.attempt,
          target: t.target,
          result: mappedStatus,
          errorCategory: result.errorCategory || null,
        });

        if (mappedStatus === 'Unknown' || mappedStatus === 'Manual Review') {
          await alertFn(
            {
              title: `Order ${order.orderId} (${t.target}) marked ${mappedStatus}`,
              orderId: order.orderId,
              stage: 'retry_worker',
              errorCategory: result.errorCategory || mappedStatus,
              message: result.errorMessage || 'Manual attention required in Google Sheets.',
            },
            { env, fetchImpl: deps.fetchImpl },
          );
        }

        processed.push({
          orderId: order.orderId,
          target: t.target,
          attempt: t.attempt,
          status: mappedStatus,
          messageId: result.messageId || null,
        });
      }

      if (fallbackTrigger) {
        try {
          await sendSmtpDownAlertFn(
            {
              orderId: order.orderId,
              context: 'Scheduled Email Retry',
              primaryErrorCategory: fallbackTrigger.primaryErrorCategory,
              primaryErrorMessage: fallbackTrigger.primaryErrorMessage,
            },
            { env, fetchImpl: deps.fetchImpl },
          );
        } catch {
          // do not fail retry batch on alert failure
        }
      }

      try {
        await updateStatusFn(statusUpdate, { env, fetchImpl: deps.fetchImpl });
      } catch (err) {
        logStructured('error', {
          orderId: order.orderId,
          stage: 'retry_status_update',
          errorCategory: err?.code || 'SHEETS_ERROR',
          message: err?.message,
        });
      }
    }

    return res.status(200).json({
      ok: true,
      processedCount: processed.length,
      exhaustedCount: exhausted.length,
      processed,
      exhausted,
    });
  };
}

export default createRetryPendingEmailsHandler();
