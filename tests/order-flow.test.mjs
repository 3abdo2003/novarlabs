import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';

import { getCatalog, validateAndPriceOrderItems } from '../api/_lib/catalog.js';
import { _clearGraphTokenCacheForTests, sendEmail, sendViaResend } from '../api/_lib/mailer.js';
import { callSheetsAction } from '../api/_lib/sheets.js';
import { _resetRateLimitForTests } from '../api/_lib/security.js';
import { createPlaceOrderHandler } from '../api/place-order.js';
import { createRetryPendingEmailsHandler } from '../api/cron/retry-pending-emails.js';
import { createResendWebhookHandler } from '../api/webhooks/resend.js';
import { createSendContactHandler } from '../api/send-contact.js';
import { createSendInquiryHandler } from '../api/send-inquiry.js';
import {
  detectCountryFromInput,
  formatPhoneAsYouType,
  validatePhoneInput,
} from '../lib/phone-utils.js';

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createBaseEnv(overrides = {}) {
  return {
    RESEND_API_KEY: 're_test_123',
    EMAIL_FROM: 'Novara Labs <orders@novaralabs.eu>',
    OWNER_EMAIL: 'support@novaralabs.eu',
    GOOGLE_SHEETS_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec',
    GOOGLE_SHEETS_SECRET: 'sheets_secret_xyz',
    CRON_SECRET: 'cron_secret_xyz',
    RESEND_WEBHOOK_SECRET: `whsec_${Buffer.from('test_webhook_secret_32bytes_1234').toString('base64')}`,
    MAX_EMAIL_ATTEMPTS: '5',
    SMTP_FALLBACK_ENABLED: 'false',
    ...overrides,
  };
}

function createStatefulSheetsHarness() {
  const orders = new Map(); // orderId -> record
  const byIdemKey = new Map(); // idempotencyKey -> orderId
  const events = [];
  let seq = 0;

  return {
    orders,
    events,
    async createOrGetOrder(order) {
      if (byIdemKey.has(order.idempotencyKey)) {
        const existingId = byIdemKey.get(order.idempotencyKey);
        return { ok: true, duplicate: true, order: orders.get(existingId) };
      }
      seq += 1;
      const orderId = `EG-2026-${String(seq).padStart(5, '0')}`;
      const record = {
        orderId,
        idempotencyKey: order.idempotencyKey,
        createdAt: new Date().toISOString(),
        region: order.region,
        customer: order.customer,
        shipping: order.shipping,
        shippingAddress: order.shippingAddress,
        payment: order.payment,
        paymentMethod: order.paymentMethod,
        notes: order.notes,
        items: order.items,
        subtotal: order.subtotal,
        shippingCost: order.shippingCost,
        total: order.total,
        orderStatus: 'New',
        ownerEmailStatus: 'Pending',
        ownerEmailId: '',
        customerEmailStatus: 'Pending',
        customerEmailId: '',
        ownerAttempts: 0,
        customerAttempts: 0,
        ownerClaimedUntil: 0,
        customerClaimedUntil: 0,
        lastError: '',
        lastAttemptAt: '',
      };
      orders.set(orderId, record);
      byIdemKey.set(order.idempotencyKey, orderId);
      return { ok: true, duplicate: false, order: record };
    },

    async updateEmailStatus(update) {
      const rec = orders.get(update.orderId);
      if (!rec) throw new Error('Order not found');
      if (update.owner) {
        if (rec.ownerEmailStatus !== 'Delivered') rec.ownerEmailStatus = update.owner.status;
        if (update.owner.messageId) rec.ownerEmailId = update.owner.messageId;
        if (typeof update.owner.attempts === 'number') rec.ownerAttempts = update.owner.attempts;
        rec.ownerClaimedUntil = 0;
      }
      if (update.customer) {
        if (rec.customerEmailStatus !== 'Delivered') rec.customerEmailStatus = update.customer.status;
        if (update.customer.messageId) rec.customerEmailId = update.customer.messageId;
        if (typeof update.customer.attempts === 'number') rec.customerAttempts = update.customer.attempts;
        rec.customerClaimedUntil = 0;
      }
      rec.lastAttemptAt = new Date().toISOString();
      return { ok: true, orderId: rec.orderId };
    },

    async claimPendingRetries({ maxAttempts, batchLimit, leaseSeconds, backoffMinutes, force, forceOrderId, forceTarget, nowMs = Date.now() }) {
      const claimed = [];
      const exhausted = [];
      for (const rec of orders.values()) {
        if (force && rec.orderId !== forceOrderId) continue;
        const targets = [];
        for (const target of ['owner', 'customer']) {
          if (force && forceTarget !== 'both' && forceTarget !== target) continue;
          const status = target === 'owner' ? rec.ownerEmailStatus : rec.customerEmailStatus;
          const attempts = target === 'owner' ? rec.ownerAttempts : rec.customerAttempts;
          const claimedUntil = target === 'owner' ? rec.ownerClaimedUntil : rec.customerClaimedUntil;

          if (!force && status !== 'Pending' && status !== 'Failed') continue;
          if (force && status === 'Delivered') continue;
          if (claimedUntil && claimedUntil > nowMs) continue;

          if (!force && attempts >= maxAttempts) {
            if (target === 'owner') rec.ownerEmailStatus = 'Manual Review';
            else rec.customerEmailStatus = 'Manual Review';
            exhausted.push({ orderId: rec.orderId, target, attempts });
            continue;
          }

          if (!force && status === 'Failed' && attempts > 0 && rec.lastAttemptAt) {
            const waitMs = (backoffMinutes[Math.min(attempts - 1, backoffMinutes.length - 1)] || 1) * 60_000;
            if (nowMs - Date.parse(rec.lastAttemptAt) < waitMs) continue;
          }

          if (claimed.length >= batchLimit) continue;

          const nextAttempt = attempts + 1;
          if (target === 'owner') {
            rec.ownerAttempts = nextAttempt;
            rec.ownerClaimedUntil = nowMs + leaseSeconds * 1000;
          } else {
            rec.customerAttempts = nextAttempt;
            rec.customerClaimedUntil = nowMs + leaseSeconds * 1000;
          }
          rec.lastAttemptAt = new Date(nowMs).toISOString();
          targets.push({ target, attempt: nextAttempt, previousStatus: status });
        }
        if (targets.length > 0) {
          claimed.push({ order: structuredClone(rec), targets });
        }
      }
      return { ok: true, claimed, exhausted };
    },

    async recordEmailEvent({ messageId, eventType, mappedStatus, details }) {
      let matchedOrder = null;
      let matchedTarget = null;
      for (const rec of orders.values()) {
        if (rec.ownerEmailId === messageId) {
          matchedOrder = rec;
          matchedTarget = 'owner';
          break;
        }
        if (rec.customerEmailId === messageId) {
          matchedOrder = rec;
          matchedTarget = 'customer';
          break;
        }
      }
      events.push({ messageId, eventType, mappedStatus, details });
      if (!matchedOrder) return { ok: true, matched: false };

      if (matchedTarget === 'owner' && matchedOrder.ownerEmailStatus !== 'Delivered' && mappedStatus) {
        matchedOrder.ownerEmailStatus = mappedStatus;
      }
      if (matchedTarget === 'customer' && matchedOrder.customerEmailStatus !== 'Delivered' && mappedStatus) {
        matchedOrder.customerEmailStatus = mappedStatus;
      }
      return { ok: true, matched: true, orderId: matchedOrder.orderId, target: matchedTarget };
    },
  };
}

function validOrderBody(overrides = {}) {
  return {
    region: 'EG',
    idempotencyKey: `idem-${crypto.randomUUID()}`,
    customer: {
      name: 'Ahmed Hassan',
      email: 'ahmed@example.com',
      phone: '+201001234567',
    },
    shipping: {
      address1: '15 Tahrir St',
      address2: 'Floor 3',
      city: 'Dokki',
      governorate: 'Giza',
    },
    payment: { method: 'COD' },
    notes: 'Call before delivery',
    items: [
      {
        slug: 'retatrutide',
        name: 'RETATRUTIDE',
        series: 'METABOLIC',
        size: '20 mg / vial',
        price: '12,000 L.E',
        quantity: 2,
      },
    ],
    ...overrides,
  };
}

test.beforeEach(() => {
  _resetRateLimitForTests();
  _clearGraphTokenCacheForTests();
});

test('1. Authoritative catalog loads from shared data/catalog.js and validates prices/variants', () => {
  const catalog = getCatalog();
  assert.ok(catalog.length >= 8);

  const valid = validateAndPriceOrderItems(
    [{ slug: 'retatrutide', size: '20 mg / vial', price: '1 L.E', quantity: 2 }],
    'EG',
    catalog,
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.items[0].unitPrice, 12000);
  assert.equal(valid.items[0].size, '20 mg / vial');
  assert.equal(valid.subtotal, 24000);
  assert.equal(valid.total, 24000);

  const badSlug = validateAndPriceOrderItems([{ slug: 'fake-peptide', size: '10 mg', quantity: 1 }], 'EG', catalog);
  assert.equal(badSlug.ok, false);

  const badSize = validateAndPriceOrderItems([{ slug: 'retatrutide', size: '999 mg', quantity: 1 }], 'EG', catalog);
  assert.equal(badSize.ok, false);

  const missingMultiSize = validateAndPriceOrderItems([{ slug: 'ghk-cu', quantity: 1 }], 'EG', catalog);
  assert.equal(missingMultiSize.ok, false);
});

test('2. Normal order creation persists to Sheets first and dispatches owner + customer emails', async () => {
  const sheets = createStatefulSheetsHarness();
  const sentEmails = [];
  const env = createBaseEnv();

  const handler = createPlaceOrderHandler({
    getEnv: () => env,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async (payload) => {
      sentEmails.push(payload);
      return {
        outcome: 'ACCEPTED',
        provider: 'resend',
        messageId: `msg_${sentEmails.length}`,
      };
    },
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const req = { method: 'POST', headers: {}, body: validOrderBody() };
  const res = createMockRes();
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.orderId, 'EG-2026-00001');
  assert.equal(res.body.total, 24000);
  assert.equal(res.body.ownerEmailStatus, 'Accepted');
  assert.equal(res.body.customerEmailStatus, 'Accepted');
  assert.equal(sentEmails.length, 2);
  assert.match(sentEmails[0].html, /20 mg \/ vial/);
  assert.match(sentEmails[1].html, /EG-2026-00001/);

  const saved = sheets.orders.get('EG-2026-00001');
  assert.equal(saved.ownerEmailId, 'msg_1');
  assert.equal(saved.customerEmailId, 'msg_2');
});

test('3. Manipulated frontend prices are ignored in favor of authoritative server prices', async () => {
  const sheets = createStatefulSheetsHarness();
  const handler = createPlaceOrderHandler({
    getEnv: createBaseEnv,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async () => ({ outcome: 'ACCEPTED', provider: 'resend', messageId: 'msg_1' }),
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const req = {
    method: 'POST',
    headers: {},
    body: validOrderBody({
      items: [
        {
          slug: 'tesamorelin',
          size: '10 mg / vial',
          price: '5 L.E', // tampered price
          quantity: 1,
        },
      ],
    }),
  };
  const res = createMockRes();
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.total, 10000); // authoritative Tesamorelin EG price
  assert.equal(sheets.orders.get('EG-2026-00001').total, 10000);
});

test('4. HTML injection attempts are escaped in owner and customer email HTML', async () => {
  const sheets = createStatefulSheetsHarness();
  const sentEmails = [];
  const handler = createPlaceOrderHandler({
    getEnv: createBaseEnv,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async (payload) => {
      sentEmails.push(payload);
      return { outcome: 'ACCEPTED', provider: 'resend', messageId: `msg_${sentEmails.length}` };
    },
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const req = {
    method: 'POST',
    headers: {},
    body: validOrderBody({
      customer: {
        name: '<script>alert("xss")</script>',
        email: 'victim@example.com',
        phone: '+201001234567',
      },
      notes: '<img src=x onerror=alert(1)>',
    }),
  };
  const res = createMockRes();
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(sentEmails[0].html, /<script>/);
  assert.doesNotMatch(sentEmails[0].html, /<img src=x/);
  assert.match(sentEmails[0].html, /&lt;script&gt;alert/);
  assert.doesNotMatch(sentEmails[1].html, /<script>/);
});

test('5. Google Sheets write failure blocks checkout confirmation and triggers operational alert', async () => {
  const alerts = [];
  let emailCalled = false;

  const handler = createPlaceOrderHandler({
    getEnv: createBaseEnv,
    createOrGetOrder: async () => {
      const err = new Error('Spreadsheet unavailable');
      err.code = 'SHEETS_TIMEOUT';
      throw err;
    },
    sendEmail: async () => {
      emailCalled = true;
      return { outcome: 'ACCEPTED', provider: 'resend', messageId: 'x' };
    },
    sendOperationalAlert: async (alert) => {
      alerts.push(alert);
      return { sent: true };
    },
  });

  const req = { method: 'POST', headers: {}, body: validOrderBody() };
  const res = createMockRes();
  await handler(req, res);

  assert.equal(res.statusCode, 502);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, 'ORDER_STORAGE_FAILED');
  assert.equal(emailCalled, false);
  assert.equal(alerts.length, 1);
});

test('6. Resend authentication failure still confirms persisted order and marks Failed for retry', async () => {
  const sheets = createStatefulSheetsHarness();
  const env = createBaseEnv();
  const mockFetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ message: 'Invalid API key' }),
  });

  const handler = createPlaceOrderHandler({
    getEnv: () => env,
    fetchImpl: mockFetch,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const req = { method: 'POST', headers: {}, body: validOrderBody() };
  const res = createMockRes();
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.ownerEmailStatus, 'Failed');
  assert.equal(res.body.customerEmailStatus, 'Failed');
  assert.equal(sheets.orders.size, 1);
});

test('7. Microsoft Graph OAuth/202, fallback on definitive rejections + alert, and UNKNOWN non-fallback protection', async () => {
  const graphEnv = createBaseEnv({
    MS_TENANT_ID: 'tenant-123',
    MS_CLIENT_ID: 'client-123',
    MS_CLIENT_SECRET: 'secret-123',
    MS_SENDER_EMAIL: 'support@novaralabs.eu',
  });

  // 7a. OAuth token acquisition + caching + HTTP 202 ACCEPTED + multiple recipients + replyTo (Resend NOT called)
  let tokenCalls = 0;
  let sendMailCalls = 0;
  let resendCalls = 0;
  let capturedSendBody = null;

  const fetch7a = async (url, opts) => {
    if (String(url).includes('/oauth2/v2.0/token')) {
      tokenCalls += 1;
      assert.equal(opts.method, 'POST');
      assert.match(opts.body, /grant_type=client_credentials/);
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'graph_tok_abc', expires_in: 3600 }),
      };
    }
    if (String(url).includes('/sendMail')) {
      sendMailCalls += 1;
      capturedSendBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 202,
        headers: { get: (h) => (h === 'request-id' ? 'req-202-id' : null) },
      };
    }
    resendCalls += 1;
    return { ok: true, status: 200, json: async () => ({ id: 'unexpected_resend' }) };
  };

  const ok1 = await sendEmail(
    {
      to: 'owner@novaralabs.eu, support@novaralabs.eu',
      replyTo: 'buyer@example.com',
      subject: 'Order #1',
      html: '<p>Hello HTML</p>',
      text: 'Hello Text',
    },
    { env: graphEnv, fetchImpl: fetch7a },
  );
  const ok2 = await sendEmail(
    {
      to: 'buyer@example.com',
      subject: 'Order #1 Confirmation',
      text: 'Plain text only',
    },
    { env: graphEnv, fetchImpl: fetch7a },
  );

  assert.equal(ok1.outcome, 'ACCEPTED');
  assert.equal(ok1.provider, 'microsoft_graph');
  assert.equal(ok1.messageId, 'req-202-id');
  assert.equal(ok2.outcome, 'ACCEPTED');
  assert.equal(tokenCalls, 1, 'OAuth token should be cached across calls');
  assert.equal(sendMailCalls, 2);
  assert.equal(resendCalls, 0);
  assert.equal(capturedSendBody.message.body.contentType, 'Text');

  // 7b. Graph OAuth invalid_client -> Resend fallback succeeds
  _clearGraphTokenCacheForTests();
  let resendCalledOnOAuthFail = false;
  const oauthFallback = await sendEmail(
    {
      to: 'customer@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'EG-2026-00001-customer-oauth',
    },
    {
      env: graphEnv,
      fetchImpl: async (url) => {
        if (String(url).includes('/oauth2/v2.0/token')) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: 'invalid_client', error_description: 'Bad secret' }),
          };
        }
        resendCalledOnOAuthFail = true;
        return { ok: true, status: 200, json: async () => ({ id: 'resend_after_oauth_err' }) };
      },
    },
  );
  assert.equal(resendCalledOnOAuthFail, true);
  assert.equal(oauthFallback.outcome, 'ACCEPTED');
  assert.equal(oauthFallback.provider, 'resend');
  assert.equal(oauthFallback.usedFallback, true);
  assert.equal(oauthFallback.primaryErrorCategory, 'GRAPH_INVALID_CREDENTIALS');

  // 7c. Graph 429 with Retry-After -> Resend fallback succeeds
  _clearGraphTokenCacheForTests();
  let resendCalledOn429 = false;
  const rateLimitFallback = await sendEmail(
    {
      to: 'customer@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'EG-2026-00001-customer-429',
    },
    {
      env: graphEnv,
      fetchImpl: async (url) => {
        if (String(url).includes('/oauth2/v2.0/token')) {
          return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
        }
        if (String(url).includes('/sendMail')) {
          return {
            ok: false,
            status: 429,
            headers: { get: (h) => (h === 'retry-after' ? '15' : null) },
            json: async () => ({ error: { code: 'ApplicationThrottled', message: 'Too many requests' } }),
          };
        }
        resendCalledOn429 = true;
        return { ok: true, status: 200, json: async () => ({ id: 'resend_after_429' }) };
      },
    },
  );
  assert.equal(resendCalledOn429, true);
  assert.equal(rateLimitFallback.outcome, 'ACCEPTED');
  assert.equal(rateLimitFallback.usedFallback, true);
  assert.equal(rateLimitFallback.primaryErrorCategory, 'GRAPH_RATE_LIMIT');

  // 7d. Graph sendMail timeout -> UNKNOWN, Resend fallback MUST NOT be called
  _clearGraphTokenCacheForTests();
  let resendCalledOnGraphTimeout = false;
  const timeoutResult = await sendEmail(
    {
      to: 'customer@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'EG-2026-00001-customer-timeout',
    },
    {
      env: graphEnv,
      fetchImpl: async (url) => {
        if (String(url).includes('/oauth2/v2.0/token')) {
          return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
        }
        if (String(url).includes('/sendMail')) {
          const err = new Error('The operation timed out');
          err.name = 'TimeoutError';
          throw err;
        }
        resendCalledOnGraphTimeout = true;
        return { ok: true, status: 200, json: async () => ({ id: 'should_not_send' }) };
      },
    },
  );
  assert.equal(timeoutResult.outcome, 'UNKNOWN');
  assert.equal(timeoutResult.provider, 'microsoft_graph');
  assert.equal(resendCalledOnGraphTimeout, false);

  // 7e. End-to-end place-order when Graph returns 403 -> Resend delivers order emails AND sends 1 Graph-down alert
  _clearGraphTokenCacheForTests();
  const sheets = createStatefulSheetsHarness();
  const resendPayloads = [];
  const orderHandler = createPlaceOrderHandler({
    getEnv: () => graphEnv,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    fetchImpl: async (url, opts) => {
      if (String(url).includes('/oauth2/v2.0/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (String(url).includes('/sendMail')) {
        return {
          ok: false,
          status: 403,
          headers: { get: () => null },
          json: async () => ({ error: { code: 'ErrorAccessDenied', message: 'Access denied' } }),
        };
      }
      const body = JSON.parse(opts.body);
      resendPayloads.push(body);
      return { ok: true, status: 200, json: async () => ({ id: `re_${resendPayloads.length}` }) };
    },
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const orderRes = createMockRes();
  await orderHandler({ method: 'POST', headers: {}, body: validOrderBody() }, orderRes);
  assert.equal(orderRes.statusCode, 200);
  assert.equal(orderRes.body.ownerEmailStatus, 'Accepted');
  assert.equal(orderRes.body.customerEmailStatus, 'Accepted');
  assert.equal(resendPayloads.length, 3);
  const alertMail = resendPayloads.find((p) => p.subject.includes('Microsoft Graph API failed'));
  assert.ok(alertMail);
  assert.ok(alertMail.to.includes('support@novaralabs.eu'));
  assert.match(alertMail.text, /Microsoft Entra|Graph API/i);
});

test('8. Owner email succeeds while customer email fails -> order confirmed, only customer retried later', async () => {
  const sheets = createStatefulSheetsHarness();
  const env = createBaseEnv();
  let callIndex = 0;

  const placeHandler = createPlaceOrderHandler({
    getEnv: () => env,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async () => {
      callIndex += 1;
      if (callIndex === 1) return { outcome: 'ACCEPTED', provider: 'resend', messageId: 'owner_1' };
      return { outcome: 'FAILED', provider: 'resend', errorCategory: 'RATE_LIMIT', errorMessage: '429' };
    },
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const res = createMockRes();
  await placeHandler({ method: 'POST', headers: {}, body: validOrderBody() }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ownerEmailStatus, 'Accepted');
  assert.equal(res.body.customerEmailStatus, 'Failed');

  // Simulate > 1 minute passing and run retry handler
  const order = sheets.orders.get('EG-2026-00001');
  order.lastAttemptAt = new Date(Date.now() - 120_000).toISOString();

  const retriedTargets = [];
  const retryHandler = createRetryPendingEmailsHandler({
    getEnv: () => env,
    claimPendingRetries: sheets.claimPendingRetries,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async (payload) => {
      retriedTargets.push(payload.to);
      return { outcome: 'ACCEPTED', provider: 'resend', messageId: 'cust_retry_2' };
    },
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const retryRes = createMockRes();
  await retryHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer cron_secret_xyz' },
      body: {},
    },
    retryRes,
  );

  assert.equal(retryRes.statusCode, 200);
  assert.deepEqual(retriedTargets, ['ahmed@example.com']);
  assert.equal(order.customerEmailStatus, 'Accepted');
  assert.equal(order.ownerEmailStatus, 'Accepted');
});

test('9. Duplicate checkout submission with same idempotencyKey returns existing order without sending duplicate emails', async () => {
  const sheets = createStatefulSheetsHarness();
  let emailCount = 0;

  const handler = createPlaceOrderHandler({
    getEnv: createBaseEnv,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async () => {
      emailCount += 1;
      return { outcome: 'ACCEPTED', provider: 'resend', messageId: `msg_${emailCount}` };
    },
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const body = validOrderBody();
  const res1 = createMockRes();
  const res2 = createMockRes();
  await handler({ method: 'POST', headers: {}, body }, res1);
  await handler({ method: 'POST', headers: {}, body }, res2);

  assert.equal(res1.body.orderId, res2.body.orderId);
  assert.equal(res2.body.duplicate, true);
  assert.equal(sheets.orders.size, 1);
  assert.equal(emailCount, 2);
});

test('10. Concurrent retry jobs cannot process the same notification twice; exhausted retries require manual recovery', async () => {
  const sheets = createStatefulSheetsHarness();
  const env = createBaseEnv({ MAX_EMAIL_ATTEMPTS: '2' });
  const alerts = [];

  await sheets.createOrGetOrder({
    ...validOrderBody(),
    shippingAddress: '15 Tahrir St, Dokki, Giza',
    paymentMethod: 'COD',
    orderItemsText: 'RETATRUTIDE x1',
    subtotal: 12000,
    shippingCost: 0,
    total: 12000,
  });

  const rec = sheets.orders.get('EG-2026-00001');
  rec.ownerEmailStatus = 'Accepted';
  rec.customerEmailStatus = 'Failed';
  rec.customerAttempts = 1;
  rec.lastAttemptAt = new Date(Date.now() - 180_000).toISOString();

  // First concurrent retry claims customer attempt 2, second sees active lease and claims nothing
  const sendCalls = [];
  const retryHandler = createRetryPendingEmailsHandler({
    getEnv: () => env,
    claimPendingRetries: sheets.claimPendingRetries,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async (payload) => {
      sendCalls.push(payload.idempotencyKey);
      return { outcome: 'FAILED', provider: 'resend', errorCategory: 'PROVIDER_REJECTED', errorMessage: 'Still failing' };
    },
    sendOperationalAlert: async (a) => {
      alerts.push(a);
      return { sent: true };
    },
  });

  const r1 = createMockRes();
  const r2 = createMockRes();
  await Promise.all([
    retryHandler({ method: 'POST', headers: { authorization: 'Bearer cron_secret_xyz' }, body: {} }, r1),
    retryHandler({ method: 'POST', headers: { authorization: 'Bearer cron_secret_xyz' }, body: {} }, r2),
  ]);

  assert.equal(sendCalls.length, 1);
  assert.equal(rec.customerEmailStatus, 'Manual Review');
  assert.equal(alerts.length, 1);

  // Manual recovery (force=true) recovers the Manual Review notification
  const forceRes = createMockRes();
  const forceHandler = createRetryPendingEmailsHandler({
    getEnv: () => env,
    claimPendingRetries: sheets.claimPendingRetries,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async () => ({ outcome: 'ACCEPTED', provider: 'resend', messageId: 'manual_ok' }),
    sendOperationalAlert: async () => ({ sent: false }),
  });
  await forceHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer cron_secret_xyz' },
      body: { orderId: 'EG-2026-00001', target: 'customer', force: true },
    },
    forceRes,
  );
  assert.equal(forceRes.statusCode, 200);
  assert.equal(rec.customerEmailStatus, 'Accepted');
  assert.equal(rec.customerEmailId, 'manual_ok');
});

test('11. Cron endpoint rejects missing or invalid CRON_SECRET', async () => {
  const retryHandler = createRetryPendingEmailsHandler({ getEnv: createBaseEnv });

  const r1 = createMockRes();
  await retryHandler({ method: 'POST', headers: {}, body: {} }, r1);
  assert.equal(r1.statusCode, 401);

  const r2 = createMockRes();
  await retryHandler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, r2);
  assert.equal(r2.statusCode, 401);
});

test('12. Google Sheets client rejects unauthorized responses from Apps Script', async () => {
  await assert.rejects(
    () =>
      callSheetsAction(
        'createOrGetOrder',
        { order: {} },
        {
          env: createBaseEnv(),
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ ok: false, code: 'UNAUTHORIZED', error: 'Unauthorized' }),
          }),
        },
      ),
    (err) => err.code === 'UNAUTHORIZED',
  );
});

test('13. Resend webhooks verify Svix signature and handle delayed/delivered/bounced events safely', async () => {
  const sheets = createStatefulSheetsHarness();
  const env = createBaseEnv();
  await sheets.createOrGetOrder({
    ...validOrderBody(),
    shippingAddress: '15 Tahrir St, Dokki, Giza',
    paymentMethod: 'COD',
    orderItemsText: 'RETATRUTIDE x1',
    subtotal: 12000,
    shippingCost: 0,
    total: 12000,
  });
  const rec = sheets.orders.get('EG-2026-00001');
  rec.ownerEmailStatus = 'Accepted';
  rec.ownerEmailId = 're_msg_99';

  const webhookHandler = createResendWebhookHandler({
    getEnv: () => env,
    recordEmailEvent: sheets.recordEmailEvent,
    nowSeconds: 1700000000,
  });

  const signPayload = (rawBody) => {
    const rawSecret = env.RESEND_WEBHOOK_SECRET.slice(6);
    const svixId = 'msg_evt_1';
    const svixTimestamp = '1700000000';
    const sig = crypto
      .createHmac('sha256', Buffer.from(rawSecret, 'base64'))
      .update(`${svixId}.${svixTimestamp}.${rawBody}`)
      .digest('base64');
    return {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': `v1,${sig}`,
    };
  };

  // Invalid signature rejected
  const badRes = createMockRes();
  await webhookHandler(
    {
      method: 'POST',
      headers: { 'svix-id': '1', 'svix-timestamp': '1700000000', 'svix-signature': 'v1,invalid' },
      rawBody: JSON.stringify({ type: 'email.delivered', data: { email_id: 're_msg_99' } }),
    },
    badRes,
  );
  assert.equal(badRes.statusCode, 401);

  // Delayed delivery keeps Accepted
  const delayedRaw = JSON.stringify({ type: 'email.delivery_delayed', data: { email_id: 're_msg_99' } });
  const delayedRes = createMockRes();
  await webhookHandler({ method: 'POST', headers: signPayload(delayedRaw), rawBody: delayedRaw }, delayedRes);
  assert.equal(delayedRes.statusCode, 200);
  assert.equal(rec.ownerEmailStatus, 'Accepted');

  // Delivered transitions to Delivered
  const deliveredRaw = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_msg_99' } });
  const deliveredRes = createMockRes();
  await webhookHandler({ method: 'POST', headers: signPayload(deliveredRaw), rawBody: deliveredRaw }, deliveredRes);
  assert.equal(deliveredRes.statusCode, 200);
  assert.equal(rec.ownerEmailStatus, 'Delivered');
});

test('14. Contact and inquiry endpoints remain functional and escape HTML', async () => {
  const sent = [];
  const contactHandler = createSendContactHandler({
    getEnv: createBaseEnv,
    sendEmail: async (p) => {
      sent.push(p);
      return { outcome: 'ACCEPTED', provider: 'resend', messageId: 'c1' };
    },
  });
  const inquiryHandler = createSendInquiryHandler({
    getEnv: createBaseEnv,
    sendEmail: async (p) => {
      sent.push(p);
      return { outcome: 'ACCEPTED', provider: 'resend', messageId: 'i1' };
    },
  });

  const cRes = createMockRes();
  await contactHandler(
    {
      method: 'POST',
      headers: {},
      body: { name: '<b>Sara</b>', email: 'sara@lab.org', reason: 'General Inquiry', message: 'Hello <script>' },
    },
    cRes,
  );
  assert.equal(cRes.statusCode, 200);
  assert.equal(cRes.body.success, true);
  assert.doesNotMatch(sent[0].html, /<script>/);

  const iRes = createMockRes();
  await inquiryHandler(
    {
      method: 'POST',
      headers: {},
      body: {
        name: 'Omar',
        email: 'omar@lab.org',
        message: 'COA please',
        product: { name: 'MOTS-C', slug: 'mots-c', series: 'METABOLIC', price: '7,000 L.E' },
      },
    },
    iRes,
  );
  assert.equal(iRes.statusCode, 200);
  assert.equal(iRes.body.success, true);
  assert.equal(sent.length, 2);
});

test('15. Google Apps Script Code.gs executes LockService + idempotent createOrGetOrder cleanly', () => {
  const code = fs.readFileSync(new URL('../google-apps-script/Code.gs', import.meta.url), 'utf8');
  const sheetsMap = new Map();
  const propsMap = new Map([['GOOGLE_SHEETS_SECRET', 'gas_secret_123']]);

  function makeMockSheet(name) {
    const data = [];
    return {
      getName: () => name,
      getLastRow: () => data.length,
      appendRow: (row) => data.push([...row]),
      setFrozenRows: () => {},
      getRange: (row, col, numRows, numCols) => ({
        setFontWeight: () => {},
        setNumberFormat: () => {},
        getValues: () => {
          const out = [];
          for (let r = 0; r < numRows; r += 1) {
            const srcRow = data[row - 1 + r] || [];
            out.push(srcRow.slice(col - 1, col - 1 + numCols));
          }
          return out;
        },
        setValues: (vals) => {
          for (let r = 0; r < vals.length; r += 1) {
            const idx = row - 1 + r;
            if (!data[idx]) data[idx] = [];
            for (let c = 0; c < vals[r].length; c += 1) {
              data[idx][col - 1 + c] = vals[r][c];
            }
          }
        },
      }),
    };
  }

  const sandbox = {
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    JSON,
    console,
    Utilities: { formatDate: () => '2026' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsMap.get(k) ?? null,
        setProperty: (k, v) => propsMap.set(k, String(v)),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => sheetsMap.get(n) || null,
        insertSheet: (n) => {
          const s = makeMockSheet(n);
          sheetsMap.set(n, s);
          return s;
        },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        setMimeType: () => txt,
      }),
    },
  };

  vm.runInNewContext(code, sandbox);

  const badAuth = JSON.parse(
    sandbox.doPost({ postData: { contents: JSON.stringify({ secret: 'wrong', action: 'createOrGetOrder' }) } }),
  );
  assert.equal(badAuth.ok, false);
  assert.equal(badAuth.code, 'UNAUTHORIZED');

  const createPayload = {
    secret: 'gas_secret_123',
    action: 'createOrGetOrder',
    order: {
      idempotencyKey: 'idem-gas-1',
      region: 'EG',
      customer: { name: 'Ali', email: 'ali@example.com', phone: '+201012345678' },
      shipping: { address1: 'Street 1', city: 'Cairo', governorate: 'Cairo' },
      shippingAddress: 'Street 1, Cairo, Cairo',
      payment: { method: 'COD' },
      paymentMethod: 'COD',
      items: [{ slug: 'mots-c', name: 'MOTS-C', size: '10 mg / vial', unitPrice: 7000, quantity: 1, subtotal: 7000 }],
      orderItemsText: 'MOTS-C x1',
      subtotal: 7000,
      shippingCost: 0,
      total: 7000,
    },
  };

  const r1 = JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(createPayload) } }));
  const r2 = JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(createPayload) } }));
  assert.equal(r1.ok, true);
  assert.equal(r1.duplicate, false);
  assert.equal(r1.order.orderId, 'EG-2026-00001');
  assert.equal(r2.ok, true);
  assert.equal(r2.duplicate, true);
  assert.equal(r2.order.orderId, 'EG-2026-00001');
  assert.equal(r2.order.customer.phone, '+201012345678');

  // Verify raw cell in Orders sheet is escaped with leading apostrophe to prevent #ERROR!
  const rawOrders = sheetsMap.get('Orders').getRange(2, 6, 1, 1).getValues();
  assert.equal(rawOrders[0][0], "'+201012345678");
});

test('16. Intelligent phone parser supports Egypt-first formats, international detection, and clear errors', () => {
  // All Egyptian local & international variants -> +201012345678
  for (const sample of ['01012345678', '010 1234 5678', '010-1234-5678', '(010) 1234 5678', '+201012345678']) {
    const res = validatePhoneInput(sample, 'EG', { required: true });
    assert.equal(res.valid, true, `Expected ${sample} to be valid`);
    assert.equal(res.e164, '+201012345678');
    assert.equal(res.country, 'EG');
  }

  // Other Egyptian mobile prefixes + landline
  assert.equal(validatePhoneInput('01112345678', 'EG').valid, true);
  assert.equal(validatePhoneInput('01212345678', 'EG').valid, true);
  assert.equal(validatePhoneInput('01512345678', 'EG').valid, true);
  assert.equal(validatePhoneInput('0223456789', 'EG').valid, true);

  // Local 010 must stay EG and never be confused with an international prefix
  const localDetect = detectCountryFromInput('01012345678', 'EG');
  assert.equal(localDetect.country, 'EG');

  // International detection: UK (+44), UAE (+971), US (+1)
  assert.equal(detectCountryFromInput('+44 7911', 'EG').country, 'GB');
  assert.equal(validatePhoneInput('+447911123456', 'EG').e164, '+447911123456');

  assert.equal(detectCountryFromInput('+971 50', 'EG').country, 'AE');
  assert.equal(validatePhoneInput('+971501234567', 'EG').e164, '+971501234567');

  const nanpPartial = detectCountryFromInput('+1', 'EG');
  assert.equal(nanpPartial.callingCode, '+1');
  assert.ok(nanpPartial.ambiguousCountries.length > 1);
  assert.equal(validatePhoneInput('+1 202-555-0123', 'EG').e164, '+12025550123');

  // Live formatting preserves digits cleanly
  assert.match(formatPhoneAsYouType('01012345678', 'EG'), /010/);

  // Specific error categories
  assert.equal(validatePhoneInput('', 'EG', { required: true }).status, 'empty');
  assert.equal(validatePhoneInput('01012', 'EG', { required: true }).status, 'incomplete');
  assert.equal(validatePhoneInput('+999123456', 'EG', { required: true }).status, 'invalid_country_code');
  assert.equal(validatePhoneInput('01012345678999', 'EG', { required: true }).status, 'invalid_length');
});

test('17. Backend place-order normalizes formatted phone to E.164 and rejects invalid phone numbers', async () => {
  const sheets = createStatefulSheetsHarness();
  const handler = createPlaceOrderHandler({
    getEnv: createBaseEnv,
    createOrGetOrder: sheets.createOrGetOrder,
    updateEmailStatus: sheets.updateEmailStatus,
    sendEmail: async () => ({ outcome: 'ACCEPTED', provider: 'resend', messageId: 'm1' }),
    sendOperationalAlert: async () => ({ sent: false }),
  });

  const okRes = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: {},
      body: validOrderBody({
        customer: {
          name: 'Mona',
          email: 'mona@example.com',
          phone: '(010) 1234-5678',
        },
      }),
    },
    okRes,
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(sheets.orders.get('EG-2026-00001').customer.phone, '+201012345678');

  const badRes = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: {},
      body: validOrderBody({
        customer: {
          name: 'Mona',
          email: 'mona@example.com',
          phone: '01012',
        },
      }),
    },
    badRes,
  );
  assert.equal(badRes.statusCode, 400);
  assert.match(badRes.body.error, /incomplete/i);
});
