import { formatPriceEG, getCatalog, validateAndPriceOrderItems } from './_lib/catalog.js';
import { getMailConfig, sendEmail, sendSmtpDownAlert } from './_lib/mailer.js';
import { createOrGetOrder, updateEmailStatus } from './_lib/sheets.js';
import { buildOrderEmails } from './_lib/templates.js';
import { sendOperationalAlert } from './_lib/alerts.js';
import {
  checkRateLimit,
  getClientIp,
  isValidEmail,
  logStructured,
  safeStr,
} from './_lib/security.js';
import { validatePhoneInput } from '../lib/phone-utils.js';

function mapOutcomeToSheetStatus(outcome) {
  if (outcome === 'ACCEPTED') return 'Accepted';
  if (outcome === 'UNKNOWN') return 'Unknown';
  return 'Failed';
}

export function createPlaceOrderHandler(deps = {}) {
  const catalogProvider = deps.getCatalog || getCatalog;
  const createOrderFn = deps.createOrGetOrder || createOrGetOrder;
  const updateStatusFn = deps.updateEmailStatus || updateEmailStatus;
  const sendEmailFn = deps.sendEmail || sendEmail;
  const sendSmtpDownAlertFn = deps.sendSmtpDownAlert || sendSmtpDownAlert;
  const alertFn = deps.sendOperationalAlert || sendOperationalAlert;
  const getEnv = deps.getEnv || (() => process.env);

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }

    const ip = getClientIp(req);
    const rate = checkRateLimit(`place-order:${ip}`, { windowMs: 60_000, max: 12 });
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: 'Too many checkout attempts. Please wait a moment and try again.',
      });
    }

    const body = req.body || {};
    const region = safeStr(body.region, 20);
    const idempotencyKey = safeStr(body.idempotencyKey, 128);
    const customerRaw = body.customer || {};
    const shippingRaw = body.shipping || {};
    const paymentRaw = body.payment || {};

    const name = safeStr(customerRaw.name, 100);
    const email = safeStr(customerRaw.email, 100);
    const phoneRaw = safeStr(customerRaw.phone, 50);

    const address1 = safeStr(shippingRaw.address1, 250);
    const address2 = safeStr(shippingRaw.address2, 250);
    const city = safeStr(shippingRaw.city, 100);
    const governorate = safeStr(shippingRaw.governorate, 100);

    const paymentMethod = safeStr(paymentRaw.method, 30);
    const instapayHandle = safeStr(paymentRaw.instapayHandle, 100);
    const notes = safeStr(body.notes, 1000);

    if (region !== 'EG') {
      return res.status(400).json({ success: false, error: 'Orders are enabled for Egypt only' });
    }

    if (!idempotencyKey || idempotencyKey.length < 8) {
      return res.status(400).json({
        success: false,
        error: 'Missing checkout idempotency key. Please refresh and try again.',
      });
    }

    if (!name || !email || !phoneRaw || !address1 || !city || !governorate) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const phoneValidation = validatePhoneInput(phoneRaw, 'EG', { required: true });
    if (!phoneValidation.valid || !phoneValidation.e164) {
      return res.status(400).json({
        success: false,
        error: phoneValidation.error || 'Please check the phone number and try again.',
      });
    }
    const phone = phoneValidation.e164;

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'Please provide a valid email address' });
    }

    if (!['INSTAPAY', 'COD'].includes(paymentMethod)) {
      return res.status(400).json({ success: false, error: 'Unsupported payment method' });
    }

    if (paymentMethod === 'INSTAPAY' && !instapayHandle) {
      return res.status(400).json({ success: false, error: 'Instapay handle is required' });
    }

    let catalog;
    try {
      catalog = catalogProvider();
    } catch (err) {
      logStructured('error', {
        orderId: null,
        stage: 'catalog_load',
        errorCategory: 'CATALOG_ERROR',
        message: err?.message,
      });
      return res.status(500).json({ success: false, error: 'Product catalog unavailable on server' });
    }

    const priced = validateAndPriceOrderItems(body.items, region, catalog);
    if (!priced.ok) {
      return res.status(400).json({ success: false, error: priced.error });
    }

    const env = getEnv();
    const mailConfig = getMailConfig(env);
    const shippingAddress = [address1, address2, `${city}, ${governorate}`].filter(Boolean).join(', ');
    const orderItemsText = priced.items
      .map(
        (i) =>
          `${i.name} (${i.series}${i.size ? ` | ${i.size}` : ''}) x${i.quantity} = ${formatPriceEG(i.subtotal)}`,
      )
      .join('; ');

    // Step 4: Persist validated order to Google Sheets FIRST (atomic idempotency check)
    let sheetResult;
    try {
      sheetResult = await createOrderFn(
        {
          idempotencyKey,
          region,
          customer: { name, email, phone },
          shipping: { address1, address2, city, governorate },
          shippingAddress,
          payment: {
            method: paymentMethod,
            ...(paymentMethod === 'INSTAPAY' ? { instapayHandle } : {}),
          },
          paymentMethod,
          notes,
          items: priced.items,
          orderItemsText,
          subtotal: priced.subtotal,
          shippingCost: priced.shippingCost,
          total: priced.total,
        },
        { env, fetchImpl: deps.fetchImpl },
      );
    } catch (err) {
      logStructured('error', {
        orderId: null,
        stage: 'sheets_create',
        storageResult: 'FAILED',
        errorCategory: err?.code || 'SHEETS_ERROR',
        message: err?.message,
      });

      await alertFn(
        {
          title: 'Order storage failed in Google Sheets',
          stage: 'sheets_create',
          errorCategory: err?.code || 'SHEETS_ERROR',
          message: 'Checkout was rejected cleanly so customer can retry; order is NOT persisted.',
        },
        { env, fetchImpl: deps.fetchImpl },
      );

      return res.status(502).json({
        success: false,
        code: 'ORDER_STORAGE_FAILED',
        error: 'Could not save your order right now. Your cart is preserved—please try again.',
      });
    }

    const recordedOrder = sheetResult.order;
    const orderId = recordedOrder.orderId;

    if (sheetResult.duplicate) {
      logStructured('info', {
        orderId,
        stage: 'idempotent_duplicate_hit',
        storageResult: 'DUPLICATE_RETURNED',
        ownerEmailResult: recordedOrder.ownerEmailStatus,
        customerEmailResult: recordedOrder.customerEmailStatus,
      });
      return res.status(200).json({
        success: true,
        duplicate: true,
        orderId,
        subtotal: recordedOrder.subtotal,
        shippingCost: recordedOrder.shippingCost,
        total: recordedOrder.total,
        ownerEmailStatus: recordedOrder.ownerEmailStatus,
        customerEmailStatus: recordedOrder.customerEmailStatus,
      });
    }

    logStructured('info', {
      orderId,
      stage: 'sheets_create',
      storageResult: 'RECORDED',
    });

    // Step 5: Send owner & customer emails independently after storage succeeds
    const emails = buildOrderEmails({
      orderId,
      customer: { name, email, phone },
      shipping: { address1, address2, city, governorate },
      payment: { method: paymentMethod, instapayHandle },
      notes,
      items: priced.items,
      subtotal: priced.subtotal,
      shippingCost: priced.shippingCost,
      total: priced.total,
    });

    const [ownerSettled, customerSettled] = await Promise.allSettled([
      sendEmailFn(
        {
          to: mailConfig.ownerEmail,
          replyTo: email,
          subject: emails.owner.subject,
          html: emails.owner.html,
          text: emails.owner.text,
          idempotencyKey: `${orderId}-owner-1`,
        },
        { env, fetchImpl: deps.fetchImpl, nodemailerImpl: deps.nodemailerImpl },
      ),
      sendEmailFn(
        {
          to: email,
          replyTo: mailConfig.ownerEmail,
          subject: emails.customer.subject,
          html: emails.customer.html,
          text: emails.customer.text,
          idempotencyKey: `${orderId}-customer-1`,
        },
        { env, fetchImpl: deps.fetchImpl, nodemailerImpl: deps.nodemailerImpl },
      ),
    ]);

    const ownerResult =
      ownerSettled.status === 'fulfilled'
        ? ownerSettled.value
        : {
            outcome: 'FAILED',
            provider: 'none',
            messageId: null,
            errorCategory: 'UNEXPECTED_ERROR',
            errorMessage: ownerSettled.reason?.message || 'Unexpected owner email error',
          };

    const customerResult =
      customerSettled.status === 'fulfilled'
        ? customerSettled.value
        : {
            outcome: 'FAILED',
            provider: 'none',
            messageId: null,
            errorCategory: 'UNEXPECTED_ERROR',
            errorMessage: customerSettled.reason?.message || 'Unexpected customer email error',
          };

    const ownerEmailStatus = mapOutcomeToSheetStatus(ownerResult.outcome);
    const customerEmailStatus = mapOutcomeToSheetStatus(customerResult.outcome);

    // Step 6: Update email statuses in Google Sheets
    try {
      await updateStatusFn(
        {
          orderId,
          owner: {
            status: ownerEmailStatus,
            messageId: ownerResult.messageId || '',
            attempts: 1,
            provider: ownerResult.provider,
            error: ownerResult.errorMessage || '',
          },
          customer: {
            status: customerEmailStatus,
            messageId: customerResult.messageId || '',
            attempts: 1,
            provider: customerResult.provider,
            error: customerResult.errorMessage || '',
          },
        },
        { env, fetchImpl: deps.fetchImpl },
      );
    } catch (statusErr) {
      logStructured('error', {
        orderId,
        stage: 'sheets_status_update',
        storageResult: 'RECORDED',
        ownerEmailResult: ownerEmailStatus,
        customerEmailResult: customerEmailStatus,
        errorCategory: statusErr?.code || 'SHEETS_STATUS_UPDATE_FAILED',
        message: statusErr?.message,
      });
    }

    logStructured(
      ownerResult.outcome === 'ACCEPTED' && customerResult.outcome === 'ACCEPTED' ? 'info' : 'warn',
      {
        orderId,
        stage: 'checkout_notifications',
        storageResult: 'RECORDED',
        ownerEmailResult: ownerEmailStatus,
        customerEmailResult: customerEmailStatus,
        errorCategory:
          ownerResult.errorCategory || customerResult.errorCategory || null,
      },
    );

    const fallbackTrigger = [ownerResult, customerResult].find((r) => r?.usedFallback);
    if (fallbackTrigger) {
      try {
        await sendSmtpDownAlertFn(
          {
            orderId,
            context: 'Place Order',
            primaryErrorCategory: fallbackTrigger.primaryErrorCategory,
            primaryErrorMessage: fallbackTrigger.primaryErrorMessage,
          },
          { env, fetchImpl: deps.fetchImpl },
        );
      } catch (alertErr) {
        logStructured('warn', {
          orderId,
          stage: 'smtp_down_alert',
          errorCategory: 'ALERT_FAILED',
          message: alertErr?.message,
        });
      }
    }

    if (ownerResult.outcome === 'UNKNOWN' || customerResult.outcome === 'UNKNOWN') {
      await alertFn(
        {
          title: 'Order email returned UNKNOWN outcome (timeout/network ambiguity)',
          orderId,
          stage: 'checkout_notifications',
          errorCategory: ownerResult.errorCategory || customerResult.errorCategory || 'UNKNOWN',
          message: `Owner=${ownerEmailStatus}, Customer=${customerEmailStatus}. Verify in Resend before manual retry.`,
        },
        { env, fetchImpl: deps.fetchImpl },
      );
    }

    // Step 7: Always confirm order if Google Sheets persistence succeeded
    return res.status(200).json({
      success: true,
      duplicate: false,
      orderId,
      subtotal: priced.subtotal,
      shippingCost: priced.shippingCost,
      total: priced.total,
      ownerEmailStatus,
      customerEmailStatus,
    });
  };
}

export default createPlaceOrderHandler();
