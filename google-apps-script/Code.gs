/**
 * Novara Labs — Google Sheets Order Register & ~5-Minute Retry Scheduler
 *
 * Script Properties required (Project Settings -> Script Properties):
 *   - GOOGLE_SHEETS_SECRET : Shared secret matching Vercel env GOOGLE_SHEETS_SECRET
 *   - VERCEL_RETRY_URL     : https://<your-domain>/api/cron/retry-pending-emails
 *   - CRON_SECRET          : Shared secret matching Vercel env CRON_SECRET
 *
 * Note: This script NEVER sends emails directly. It acts strictly as:
 *   1. Locked persistent order register (Orders + EmailEvents sheets)
 *   2. Time-driven scheduler (~5 min) triggering the Vercel retry endpoint
 *   3. Manual recovery menu inside Google Sheets
 */

var ORDERS_SHEET_NAME = 'Orders';
var EVENTS_SHEET_NAME = 'EmailEvents';

var ORDERS_HEADERS = [
  'Order ID',
  'Idempotency Key',
  'Created At',
  'Customer Name',
  'Customer Email',
  'Customer Phone',
  'Shipping Address',
  'Region',
  'Payment Method',
  'Order Items',
  'Subtotal',
  'Shipping Cost',
  'Total',
  'Order Status',
  'Owner Email Status',
  'Owner Email ID',
  'Customer Email Status',
  'Customer Email ID',
  'Owner Attempts',
  'Customer Attempts',
  'Last Error',
  'Last Attempt At',
  'Owner Claimed Until',
  'Customer Claimed Until',
  'Items JSON'
];

var EVENTS_HEADERS = [
  'Timestamp',
  'Order ID',
  'Target',
  'Provider',
  'Event Type',
  'Message ID',
  'Details'
];

// 1-based column indices for Orders
var COL = {
  ORDER_ID: 1,
  IDEMPOTENCY_KEY: 2,
  CREATED_AT: 3,
  CUSTOMER_NAME: 4,
  CUSTOMER_EMAIL: 5,
  CUSTOMER_PHONE: 6,
  SHIPPING_ADDRESS: 7,
  REGION: 8,
  PAYMENT_METHOD: 9,
  ORDER_ITEMS: 10,
  SUBTOTAL: 11,
  SHIPPING_COST: 12,
  TOTAL: 13,
  ORDER_STATUS: 14,
  OWNER_EMAIL_STATUS: 15,
  OWNER_EMAIL_ID: 16,
  CUSTOMER_EMAIL_STATUS: 17,
  CUSTOMER_EMAIL_ID: 18,
  OWNER_ATTEMPTS: 19,
  CUSTOMER_ATTEMPTS: 20,
  LAST_ERROR: 21,
  LAST_ATTEMPT_AT: 22,
  OWNER_CLAIMED_UNTIL: 23,
  CUSTOMER_CLAIMED_UNTIL: 24,
  ITEMS_JSON: 25
};

/**
 * Adds a custom operator menu in Google Sheets for manual recovery & setup.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Novara Orders')
    .addItem('Initialize Sheets', 'initializeSheets')
    .addItem('Install 5-Minute Retry Trigger', 'installRetryTrigger')
    .addSeparator()
    .addItem('Run Pending Email Retries Now', 'triggerVercelRetry')
    .addItem('Force Retry Selected Order (Both)', 'manualRetrySelectedBoth')
    .addItem('Force Retry Selected Order (Owner Only)', 'manualRetrySelectedOwner')
    .addItem('Force Retry Selected Order (Customer Only)', 'manualRetrySelectedCustomer')
    .addToUi();
}

/**
 * Ensures Orders and EmailEvents sheets and headers exist.
 */
function initializeSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheetWithHeaders_(ss, ORDERS_SHEET_NAME, ORDERS_HEADERS);
  ensureSheetWithHeaders_(ss, EVENTS_SHEET_NAME, EVENTS_HEADERS);
}

function ensureSheetWithHeaders_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else {
    var existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    if (String(existing[0] || '').trim() === '') {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    }
  }
  return sheet;
}

/**
 * Installs an approximately 5-minute time-driven trigger for triggerVercelRetry.
 * Safe to run multiple times (replaces existing trigger for the same handler).
 */
function installRetryTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'triggerVercelRetry') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('triggerVercelRetry')
    .timeBased()
    .everyMinutes(5)
    .create();
}

/**
 * Time-driven scheduler entry point (~every 5 minutes).
 * Calls the Vercel retry endpoint with CRON_SECRET; does NOT send emails itself.
 */
function triggerVercelRetry() {
  return callVercelRetryEndpoint_({ source: 'apps-script-trigger' });
}

function manualRetrySelectedBoth() {
  manualRetrySelected_('both');
}

function manualRetrySelectedOwner() {
  manualRetrySelected_('owner');
}

function manualRetrySelectedCustomer() {
  manualRetrySelected_('customer');
}

function manualRetrySelected_(target) {
  var ui = SpreadsheetApp.getUi();
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  if (sheet.getName() !== ORDERS_SHEET_NAME) {
    ui.alert('Please select an order row in the "' + ORDERS_SHEET_NAME + '" sheet.');
    return;
  }
  var row = sheet.getActiveRange().getRow();
  if (row <= 1) {
    ui.alert('Please select a data row (row 2 or below).');
    return;
  }
  var orderId = String(sheet.getRange(row, COL.ORDER_ID).getValue() || '').trim();
  if (!orderId) {
    ui.alert('No Order ID found in the selected row.');
    return;
  }

  var response = ui.alert(
    'Confirm Manual Email Recovery',
    'Force retry "' + target + '" notification for order ' + orderId + '?\n\n' +
      'If the previous status was "Unknown", verify in Resend first so you do not send a duplicate email.',
    ui.ButtonSet.YES_NO
  );
  if (response !== ui.Button.YES) return;

  var result = callVercelRetryEndpoint_({
    source: 'sheets-manual-menu',
    orderId: orderId,
    target: target,
    force: true
  });
  ui.alert('Recovery result for ' + orderId + ':\n' + JSON.stringify(result, null, 2));
}

function callVercelRetryEndpoint_(payload) {
  var props = PropertiesService.getScriptProperties();
  var url = String(props.getProperty('VERCEL_RETRY_URL') || '').trim();
  var cronSecret = String(props.getProperty('CRON_SECRET') || '').trim();

  if (!url || !cronSecret) {
    throw new Error('Missing VERCEL_RETRY_URL or CRON_SECRET in Script Properties.');
  }

  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + cronSecret
    },
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true
  });

  var status = res.getResponseCode();
  var text = res.getContentText();
  if (status < 200 || status >= 300) {
    console.error('Vercel retry endpoint error (' + status + '): ' + text);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    return { ok: false, status: status, raw: text };
  }
}

/**
 * Constant-time string equality helper.
 */
function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Web App POST entry point called server-to-server from Vercel API functions.
 */
function doPost(e) {
  var lock = null;
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, code: 'BAD_REQUEST', error: 'Empty request body' });
    }

    var body = JSON.parse(e.postData.contents);
    var expectedSecret = String(
      PropertiesService.getScriptProperties().getProperty('GOOGLE_SHEETS_SECRET') || ''
    ).trim();

    if (!expectedSecret || !constantTimeEqual_(String(body.secret || ''), expectedSecret)) {
      return jsonResponse_({ ok: false, code: 'UNAUTHORIZED', error: 'Unauthorized' });
    }

    lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) {
      return jsonResponse_({ ok: false, code: 'LOCK_TIMEOUT', error: 'Could not acquire spreadsheet lock' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var ordersSheet = ensureSheetWithHeaders_(ss, ORDERS_SHEET_NAME, ORDERS_HEADERS);
    var eventsSheet = ensureSheetWithHeaders_(ss, EVENTS_SHEET_NAME, EVENTS_HEADERS);

    var action = String(body.action || '');
    if (action === 'createOrGetOrder') {
      return jsonResponse_(handleCreateOrGetOrder_(ordersSheet, eventsSheet, body.order));
    }
    if (action === 'updateEmailStatus') {
      return jsonResponse_(handleUpdateEmailStatus_(ordersSheet, eventsSheet, body));
    }
    if (action === 'claimPendingRetries') {
      return jsonResponse_(handleClaimPendingRetries_(ordersSheet, eventsSheet, body));
    }
    if (action === 'recordEmailEvent') {
      return jsonResponse_(handleRecordEmailEvent_(ordersSheet, eventsSheet, body));
    }

    return jsonResponse_({ ok: false, code: 'UNKNOWN_ACTION', error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: 'SCRIPT_ERROR',
      error: err && err.message ? err.message : String(err)
    });
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (ignore) {}
    }
  }
}

function generateSequentialOrderId_(region) {
  var props = PropertiesService.getScriptProperties();
  var year = Utilities.formatDate(new Date(), 'UTC', 'yyyy');
  var key = 'ORDER_SEQ_' + year;
  var current = Number(props.getProperty(key) || '0') || 0;
  var next = current + 1;
  props.setProperty(key, String(next));
  var padded = ('00000' + next).slice(-5);
  return (region || 'EG') + '-' + year + '-' + padded;
}

function safeSheetText_(val) {
  var s = String(val == null ? '' : val);
  if (!s) return '';
  if (/^[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function rowToOrderObj_(rowValues) {
  var items = [];
  try {
    items = JSON.parse(String(rowValues[COL.ITEMS_JSON - 1] || '[]'));
  } catch (e) {
    items = [];
  }

  return {
    orderId: String(rowValues[COL.ORDER_ID - 1] || ''),
    idempotencyKey: String(rowValues[COL.IDEMPOTENCY_KEY - 1] || ''),
    createdAt: String(rowValues[COL.CREATED_AT - 1] || ''),
    customer: {
      name: String(rowValues[COL.CUSTOMER_NAME - 1] || '').replace(/^'/, ''),
      email: String(rowValues[COL.CUSTOMER_EMAIL - 1] || '').replace(/^'/, ''),
      phone: String(rowValues[COL.CUSTOMER_PHONE - 1] || '').replace(/^'/, '')
    },
    shippingAddress: String(rowValues[COL.SHIPPING_ADDRESS - 1] || ''),
    region: String(rowValues[COL.REGION - 1] || ''),
    paymentMethod: String(rowValues[COL.PAYMENT_METHOD - 1] || ''),
    orderItemsText: String(rowValues[COL.ORDER_ITEMS - 1] || ''),
    subtotal: Number(rowValues[COL.SUBTOTAL - 1] || 0),
    shippingCost: Number(rowValues[COL.SHIPPING_COST - 1] || 0),
    total: Number(rowValues[COL.TOTAL - 1] || 0),
    orderStatus: String(rowValues[COL.ORDER_STATUS - 1] || 'New'),
    ownerEmailStatus: String(rowValues[COL.OWNER_EMAIL_STATUS - 1] || 'Pending'),
    ownerEmailId: String(rowValues[COL.OWNER_EMAIL_ID - 1] || ''),
    customerEmailStatus: String(rowValues[COL.CUSTOMER_EMAIL_STATUS - 1] || 'Pending'),
    customerEmailId: String(rowValues[COL.CUSTOMER_EMAIL_ID - 1] || ''),
    ownerAttempts: Number(rowValues[COL.OWNER_ATTEMPTS - 1] || 0),
    customerAttempts: Number(rowValues[COL.CUSTOMER_ATTEMPTS - 1] || 0),
    lastError: String(rowValues[COL.LAST_ERROR - 1] || ''),
    lastAttemptAt: String(rowValues[COL.LAST_ATTEMPT_AT - 1] || ''),
    items: items
  };
}

function findOrderRowByColumn_(ordersSheet, colIndex, value) {
  var lastRow = ordersSheet.getLastRow();
  if (lastRow < 2 || !value) return -1;
  var values = ordersSheet.getRange(2, colIndex, lastRow - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '').trim() === String(value).trim()) {
      return i + 2;
    }
  }
  return -1;
}

function appendEvent_(eventsSheet, orderId, target, provider, eventType, messageId, details) {
  eventsSheet.appendRow([
    new Date().toISOString(),
    orderId || '',
    target || 'system',
    provider || '',
    eventType || '',
    messageId || '',
    String(details || '').slice(0, 500)
  ]);
}

function handleCreateOrGetOrder_(ordersSheet, eventsSheet, order) {
  if (!order || !order.idempotencyKey || !order.customer || !order.customer.email) {
    return { ok: false, code: 'INVALID_ORDER_PAYLOAD', error: 'Missing required order fields' };
  }

  var existingRow = findOrderRowByColumn_(ordersSheet, COL.IDEMPOTENCY_KEY, order.idempotencyKey);
  if (existingRow !== -1) {
    var existingValues = ordersSheet.getRange(existingRow, 1, 1, ORDERS_HEADERS.length).getValues()[0];
    return {
      ok: true,
      duplicate: true,
      order: rowToOrderObj_(existingValues)
    };
  }

  var nowIso = new Date().toISOString();
  var orderId = generateSequentialOrderId_(order.region || 'EG');
  var row = [
    orderId,
    String(order.idempotencyKey),
    nowIso,
    safeSheetText_(order.customer.name || ''),
    safeSheetText_(order.customer.email || ''),
    safeSheetText_(order.customer.phone || ''),
    safeSheetText_(order.shippingAddress || ''),
    String(order.region || 'EG'),
    String(order.paymentMethod || 'COD'),
    safeSheetText_(order.orderItemsText || ''),
    Number(order.subtotal || 0),
    Number(order.shippingCost || 0),
    Number(order.total || 0),
    'New',
    'Pending',
    '',
    'Pending',
    '',
    0,
    0,
    '',
    '',
    '',
    '',
    JSON.stringify({
      items: order.items || [],
      shipping: order.shipping || {},
      payment: order.payment || {},
      notes: order.notes || ''
    })
  ];

  ordersSheet.appendRow(row);
  var insertedRow = ordersSheet.getLastRow();
  if (typeof ordersSheet.getRange === 'function') {
    var phoneRange = ordersSheet.getRange(insertedRow, COL.CUSTOMER_PHONE);
    if (phoneRange && typeof phoneRange.setNumberFormat === 'function') {
      phoneRange.setNumberFormat('@');
    }
  }
  appendEvent_(eventsSheet, orderId, 'system', 'sheets', 'ORDER_CREATED', '', 'Order persisted');
  SpreadsheetApp.flush();

  return {
    ok: true,
    duplicate: false,
    order: rowToOrderObj_(row)
  };
}

function handleUpdateEmailStatus_(ordersSheet, eventsSheet, body) {
  var orderId = String(body.orderId || '').trim();
  if (!orderId) {
    return { ok: false, code: 'MISSING_ORDER_ID', error: 'Order ID is required' };
  }
  var rowIdx = findOrderRowByColumn_(ordersSheet, COL.ORDER_ID, orderId);
  if (rowIdx === -1) {
    return { ok: false, code: 'ORDER_NOT_FOUND', error: 'Order not found: ' + orderId };
  }

  var nowIso = new Date().toISOString();
  var rowValues = ordersSheet.getRange(rowIdx, 1, 1, ORDERS_HEADERS.length).getValues()[0];

  if (body.owner) {
    // Do not downgrade Delivered status
    if (String(rowValues[COL.OWNER_EMAIL_STATUS - 1]) !== 'Delivered') {
      rowValues[COL.OWNER_EMAIL_STATUS - 1] = body.owner.status || rowValues[COL.OWNER_EMAIL_STATUS - 1];
    }
    if (body.owner.messageId) {
      rowValues[COL.OWNER_EMAIL_ID - 1] = body.owner.messageId;
    }
    if (typeof body.owner.attempts === 'number') {
      rowValues[COL.OWNER_ATTEMPTS - 1] = body.owner.attempts;
    } else if (body.owner.incrementAttempt) {
      rowValues[COL.OWNER_ATTEMPTS - 1] = Number(rowValues[COL.OWNER_ATTEMPTS - 1] || 0) + 1;
    }
    rowValues[COL.OWNER_CLAIMED_UNTIL - 1] = '';
    appendEvent_(
      eventsSheet,
      orderId,
      'owner',
      body.owner.provider || 'resend',
      'STATUS_' + String(body.owner.status || 'UPDATED').toUpperCase(),
      body.owner.messageId || '',
      body.owner.error || ''
    );
  }

  if (body.customer) {
    if (String(rowValues[COL.CUSTOMER_EMAIL_STATUS - 1]) !== 'Delivered') {
      rowValues[COL.CUSTOMER_EMAIL_STATUS - 1] = body.customer.status || rowValues[COL.CUSTOMER_EMAIL_STATUS - 1];
    }
    if (body.customer.messageId) {
      rowValues[COL.CUSTOMER_EMAIL_ID - 1] = body.customer.messageId;
    }
    if (typeof body.customer.attempts === 'number') {
      rowValues[COL.CUSTOMER_ATTEMPTS - 1] = body.customer.attempts;
    } else if (body.customer.incrementAttempt) {
      rowValues[COL.CUSTOMER_ATTEMPTS - 1] = Number(rowValues[COL.CUSTOMER_ATTEMPTS - 1] || 0) + 1;
    }
    rowValues[COL.CUSTOMER_CLAIMED_UNTIL - 1] = '';
    appendEvent_(
      eventsSheet,
      orderId,
      'customer',
      body.customer.provider || 'resend',
      'STATUS_' + String(body.customer.status || 'UPDATED').toUpperCase(),
      body.customer.messageId || '',
      body.customer.error || ''
    );
  }

  var errors = [];
  if (body.owner && body.owner.error) errors.push('Owner: ' + body.owner.error);
  if (body.customer && body.customer.error) errors.push('Customer: ' + body.customer.error);
  if (errors.length > 0) {
    rowValues[COL.LAST_ERROR - 1] = errors.join(' | ').slice(0, 500);
  } else if (
    rowValues[COL.OWNER_EMAIL_STATUS - 1] === 'Accepted' &&
    rowValues[COL.CUSTOMER_EMAIL_STATUS - 1] === 'Accepted'
  ) {
    rowValues[COL.LAST_ERROR - 1] = '';
  }

  rowValues[COL.LAST_ATTEMPT_AT - 1] = nowIso;
  ordersSheet.getRange(rowIdx, 1, 1, ORDERS_HEADERS.length).setValues([rowValues]);
  SpreadsheetApp.flush();

  return { ok: true, orderId: orderId };
}

function handleClaimPendingRetries_(ordersSheet, eventsSheet, body) {
  var lastRow = ordersSheet.getLastRow();
  if (lastRow < 2) {
    return { ok: true, claimed: [], exhausted: [] };
  }

  var maxAttempts = Number(body.maxAttempts || 5);
  var batchLimit = Number(body.batchLimit || 5);
  var leaseSeconds = Number(body.leaseSeconds || 120);
  var backoffMinutes = Array.isArray(body.backoffMinutes) ? body.backoffMinutes : [1, 2, 3, 4, 10];
  var forceOrderId = String(body.forceOrderId || '').trim();
  var forceTarget = String(body.forceTarget || 'both').trim();
  var force = Boolean(body.force && forceOrderId);

  var nowMs = Date.now();
  var nowIso = new Date(nowMs).toISOString();
  var leaseUntilIso = new Date(nowMs + leaseSeconds * 1000).toISOString();

  var range = ordersSheet.getRange(2, 1, lastRow - 1, ORDERS_HEADERS.length);
  var rows = range.getValues();
  var dirty = false;
  var claimed = [];
  var exhausted = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var orderId = String(r[COL.ORDER_ID - 1] || '').trim();
    if (!orderId) continue;
    if (force && orderId !== forceOrderId) continue;

    var targets = ['owner', 'customer'];
    var claimedTargets = [];

    for (var t = 0; t < targets.length; t++) {
      var target = targets[t];
      if (force && forceTarget !== 'both' && forceTarget !== target) continue;

      var statusCol = target === 'owner' ? COL.OWNER_EMAIL_STATUS - 1 : COL.CUSTOMER_EMAIL_STATUS - 1;
      var attemptsCol = target === 'owner' ? COL.OWNER_ATTEMPTS - 1 : COL.CUSTOMER_ATTEMPTS - 1;
      var claimedCol = target === 'owner' ? COL.OWNER_CLAIMED_UNTIL - 1 : COL.CUSTOMER_CLAIMED_UNTIL - 1;

      var status = String(r[statusCol] || 'Pending');
      var attempts = Number(r[attemptsCol] || 0);
      var claimedUntilStr = String(r[claimedCol] || '').trim();
      var claimedUntilMs = claimedUntilStr ? Date.parse(claimedUntilStr) : 0;

      // Never auto-retry Delivered, Accepted, Bounced, Unknown, or Manual Review
      if (!force && status !== 'Pending' && status !== 'Failed') {
        continue;
      }
      // Even in manual force mode, refuse to duplicate an already-Delivered notification
      if (force && status === 'Delivered') {
        continue;
      }

      // Skip if another concurrent retry invocation holds an active lease
      if (claimedUntilMs && claimedUntilMs > nowMs) {
        continue;
      }

      // Transition exhausted Failed notifications to Manual Review
      if (!force && attempts >= maxAttempts) {
        r[statusCol] = 'Manual Review';
        r[claimedCol] = '';
        r[COL.LAST_ERROR - 1] = ('Max retry attempts (' + maxAttempts + ') reached for ' + target).slice(0, 500);
        dirty = true;
        exhausted.push({ orderId: orderId, target: target, attempts: attempts });
        appendEvent_(
          eventsSheet,
          orderId,
          target,
          'system',
          'MANUAL_REVIEW_REQUIRED',
          '',
          'Reached maxAttempts=' + maxAttempts
        );
        continue;
      }

      if (!force && status === 'Failed' && attempts > 0) {
        var lastAttemptStr = String(r[COL.LAST_ATTEMPT_AT - 1] || '').trim();
        var lastAttemptMs = lastAttemptStr ? Date.parse(lastAttemptStr) : 0;
        var idx = Math.min(attempts - 1, backoffMinutes.length - 1);
        var waitMs = Number(backoffMinutes[idx] || 1) * 60 * 1000;
        if (lastAttemptMs && nowMs - lastAttemptMs < waitMs) {
          continue;
        }
      }

      if (claimed.length >= batchLimit) continue;

      r[attemptsCol] = attempts + 1;
      r[claimedCol] = leaseUntilIso;
      r[COL.LAST_ATTEMPT_AT - 1] = nowIso;
      dirty = true;
      claimedTargets.push({
        target: target,
        attempt: attempts + 1,
        previousStatus: status
      });
    }

    if (claimedTargets.length > 0) {
      var parsedJson = {};
      try {
        parsedJson = JSON.parse(String(r[COL.ITEMS_JSON - 1] || '{}'));
      } catch (e) {
        parsedJson = {};
      }

      claimed.push({
        order: {
          orderId: orderId,
          createdAt: String(r[COL.CREATED_AT - 1] || ''),
          region: String(r[COL.REGION - 1] || 'EG'),
          customer: {
            name: String(r[COL.CUSTOMER_NAME - 1] || ''),
            email: String(r[COL.CUSTOMER_EMAIL - 1] || ''),
            phone: String(r[COL.CUSTOMER_PHONE - 1] || '')
          },
          shipping: parsedJson.shipping || {
            address1: String(r[COL.SHIPPING_ADDRESS - 1] || ''),
            address2: '',
            city: '',
            governorate: ''
          },
          payment: parsedJson.payment || {
            method: String(r[COL.PAYMENT_METHOD - 1] || 'COD')
          },
          notes: parsedJson.notes || '',
          items: Array.isArray(parsedJson.items) ? parsedJson.items : [],
          subtotal: Number(r[COL.SUBTOTAL - 1] || 0),
          shippingCost: Number(r[COL.SHIPPING_COST - 1] || 0),
          total: Number(r[COL.TOTAL - 1] || 0)
        },
        targets: claimedTargets
      });
    }
  }

  if (dirty) {
    range.setValues(rows);
    SpreadsheetApp.flush();
  }

  return {
    ok: true,
    claimed: claimed,
    exhausted: exhausted
  };
}

function handleRecordEmailEvent_(ordersSheet, eventsSheet, body) {
  var messageId = String(body.messageId || '').trim();
  var eventType = String(body.eventType || '').trim();
  var mappedStatus = String(body.mappedStatus || '').trim();
  var details = String(body.details || '');

  if (!messageId || !eventType) {
    return { ok: false, code: 'INVALID_EVENT', error: 'messageId and eventType are required' };
  }

  var rowIdx = findOrderRowByColumn_(ordersSheet, COL.OWNER_EMAIL_ID, messageId);
  var target = 'owner';
  if (rowIdx === -1) {
    rowIdx = findOrderRowByColumn_(ordersSheet, COL.CUSTOMER_EMAIL_ID, messageId);
    target = 'customer';
  }

  if (rowIdx === -1) {
    appendEvent_(eventsSheet, '', 'unknown', 'resend', eventType, messageId, details);
    SpreadsheetApp.flush();
    return { ok: true, matched: false };
  }

  var rowValues = ordersSheet.getRange(rowIdx, 1, 1, ORDERS_HEADERS.length).getValues()[0];
  var orderId = String(rowValues[COL.ORDER_ID - 1] || '');
  var statusCol = target === 'owner' ? COL.OWNER_EMAIL_STATUS - 1 : COL.CUSTOMER_EMAIL_STATUS - 1;
  var currentStatus = String(rowValues[statusCol] || '');

  // Never downgrade Delivered back to an earlier state
  if (mappedStatus && currentStatus !== 'Delivered') {
    rowValues[statusCol] = mappedStatus;
  }
  if (mappedStatus === 'Bounced' || mappedStatus === 'Failed') {
    rowValues[COL.LAST_ERROR - 1] = (target + ' ' + eventType + ': ' + details).slice(0, 500);
  }
  rowValues[COL.LAST_ATTEMPT_AT - 1] = new Date().toISOString();

  ordersSheet.getRange(rowIdx, 1, 1, ORDERS_HEADERS.length).setValues([rowValues]);
  appendEvent_(eventsSheet, orderId, target, 'resend', eventType, messageId, details);
  SpreadsheetApp.flush();

  return { ok: true, matched: true, orderId: orderId, target: target };
}
