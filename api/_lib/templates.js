import { formatPriceEG } from './catalog.js';
import { escapeHtml, stripHeaderBreaks } from './security.js';

const LOGO_URL = 'https://novaralabs.eu/logo.png';

const COMMON_ORDER_STYLE = `
  <style>
      body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1a1a1a; margin: 0; padding: 0; }
      .container { max-width: 600px; margin: 0 auto; padding: 40px 20px; }
      .logo { margin-bottom: 40px; }
      .logo img { height: 60px; width: auto; }
      .header { margin-bottom: 32px; }
      .header h1 { font-size: 24px; font-weight: 900; text-transform: uppercase; letter-spacing: -0.02em; margin: 0; }
      .section { margin-bottom: 32px; padding: 24px; background: #f9f9f9; border-radius: 16px; border: 1px solid #efefef; }
      .section-title { font-size: 10px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.2em; color: #999; margin-bottom: 12px; }
      .detail-row { margin-bottom: 8px; font-size: 14px; }
      .detail-label { font-weight: 700; color: #666; width: 100px; display: inline-block; }
      .item-row { display: flex; justify-content: space-between; border-bottom: 1px solid #eee; padding: 8px 0; font-size: 14px; }
      .item-row:last-child { border-bottom: none; }
      .item-name { font-weight: 700; }
      .footer { margin-top: 40px; font-size: 12px; color: #999; border-top: 1px solid #efefef; padding-top: 24px; }
  </style>
`;

/**
 * Formats order items into plain text and escaped HTML consistently for both
 * initial checkout notifications and automated retry runs.
 */
export function buildOrderEmails(order) {
  const {
    orderId,
    customer,
    shipping,
    payment,
    notes,
    items,
    subtotal,
    shippingCost = 0,
    total,
  } = order;

  const shippingLines = [
    shipping.address1,
    shipping.address2 ? shipping.address2 : '',
    `${shipping.city}, ${shipping.governorate}`,
  ]
    .filter(Boolean)
    .join('\n');

  const itemsText =
    items
      .map(
        (i) =>
          `- ${i.name} (${i.series}${i.size ? ` • ${i.size}` : ''}): ${formatPriceEG(i.unitPrice)} x ${i.quantity} = ${formatPriceEG(i.subtotal)}`,
      )
      .join('\n') +
    `\n\nSUBTOTAL: ${formatPriceEG(subtotal)}` +
    `\nSHIPPING: ${shippingCost > 0 ? formatPriceEG(shippingCost) : 'Pending confirmation'}` +
    `\nGRAND TOTAL: ${formatPriceEG(total)}`;

  const itemsHtml = items
    .map(
      (i) => `
    <div class="item-row">
        <span><span class="item-name">${escapeHtml(i.name)}</span> (${escapeHtml(i.series)}${i.size ? ` &bull; ${escapeHtml(i.size)}` : ''})</span>
        <span>${escapeHtml(formatPriceEG(i.unitPrice))} x ${escapeHtml(i.quantity)} = <strong>${escapeHtml(formatPriceEG(i.subtotal))}</strong></span>
    </div>
  `,
    )
    .join('');

  const totalHtml = `
    <div style="margin-top: 16px; padding-top: 12px; border-top: 1px solid #eee; display: flex; justify-content: space-between; font-size: 13px; color: #666;">
        <span>SUBTOTAL</span>
        <span>${escapeHtml(formatPriceEG(subtotal))}</span>
    </div>
    <div style="margin-top: 6px; display: flex; justify-content: space-between; font-size: 13px; color: #666;">
        <span>SHIPPING</span>
        <span>${escapeHtml(shippingCost > 0 ? formatPriceEG(shippingCost) : 'Pending confirmation')}</span>
    </div>
    <div style="margin-top: 12px; padding-top: 12px; border-top: 2px solid #eee; display: flex; justify-content: space-between; font-size: 18px; font-weight: 900;">
        <span>GRAND TOTAL</span>
        <span>${escapeHtml(formatPriceEG(total))}</span>
    </div>
  `;

  const supportSubject = stripHeaderBreaks(`New Egypt order: ${orderId}`);
  const customerSubject = stripHeaderBreaks(`Novara Labs — Order confirmation (${orderId})`);

  const supportHtml = `
  <!DOCTYPE html>
  <html>
  <head><meta charset="utf-8">${COMMON_ORDER_STYLE}</head>
  <body>
      <div class="container">
          <div class="logo"><img src="${LOGO_URL}" alt="Novara Labs"></div>
          <div class="header"><h1>New Order: ${escapeHtml(orderId)}</h1></div>
          <div class="section">
              <div class="section-title">Customer Info</div>
              <div class="detail-row"><span class="detail-label">Name:</span> ${escapeHtml(customer.name)}</div>
              <div class="detail-row"><span class="detail-label">Email:</span> ${escapeHtml(customer.email)}</div>
              <div class="detail-row"><span class="detail-label">Phone:</span> ${escapeHtml(customer.phone)}</div>
          </div>
          <div class="section">
              <div class="section-title">Shipping</div>
              <div style="font-size: 14px; white-space: pre-wrap;">${escapeHtml(shippingLines)}</div>
          </div>
          <div class="section">
              <div class="section-title">Payment</div>
              <div class="detail-row"><span class="detail-label">Method:</span> ${escapeHtml(payment.method)}</div>
              ${payment.method === 'INSTAPAY' && payment.instapayHandle ? `<div class="detail-row"><span class="detail-label">Instapay:</span> ${escapeHtml(payment.instapayHandle)}</div>` : ''}
          </div>
          <div class="section">
              <div class="section-title">Items</div>
              ${itemsHtml}
              ${totalHtml}
          </div>
          ${notes ? `<div class="section"><div class="section-title">Notes</div><div style="font-size: 14px; white-space: pre-wrap;">${escapeHtml(notes)}</div></div>` : ''}
          <div class="footer">&copy; Novara Labs. Middle East Distribution.</div>
      </div>
  </body>
  </html>
  `;

  const customerHtml = `
  <!DOCTYPE html>
  <html>
  <head><meta charset="utf-8">${COMMON_ORDER_STYLE}</head>
  <body>
      <div class="container">
          <div class="logo"><img src="${LOGO_URL}" alt="Novara Labs"></div>
          <div class="header"><h1>Order Received</h1></div>
          <p style="font-size: 15px;">Hi ${escapeHtml(customer.name)},</p>
          <p style="font-size: 15px;">We've received your order request (<strong>${escapeHtml(orderId)}</strong>). Our team will contact you shortly to confirm availability and finalize shipping.</p>
          
          <div class="section">
              <div class="section-title">Order Summary (${escapeHtml(orderId)})</div>
              ${itemsHtml}
              ${totalHtml}
          </div>

          <div class="section">
              <div class="section-title">Shipping To</div>
              <div style="font-size: 14px; white-space: pre-wrap;">${escapeHtml(shippingLines)}</div>
          </div>

          <p style="font-size: 13px; color: #666;">Need help? Reply to this email or visit <a href="https://novaralabs.eu" style="color: #ff6b00;">novaralabs.eu</a></p>
          <div class="footer">&copy; Novara Labs. High-performance research compounds.</div>
      </div>
  </body>
  </html>
  `;

  const supportText = [
    `New Order: ${orderId}`,
    `Customer: ${customer.name} (${customer.email}, ${customer.phone})`,
    `Shipping:\n${shippingLines}`,
    `Payment: ${payment.method}${payment.method === 'INSTAPAY' && payment.instapayHandle ? ` (${payment.instapayHandle})` : ''}`,
    `Items:\n${itemsText}`,
    notes ? `Notes: ${notes}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const customerText = [
    `Hi ${customer.name},`,
    `We've received your order request (${orderId}). Our team will contact you shortly to confirm availability and finalize shipping.`,
    `Order Summary:\n${itemsText}`,
    `Shipping To:\n${shippingLines}`,
    `Need help? Reply to this email or visit https://novaralabs.eu`,
  ].join('\n\n');

  return {
    owner: {
      subject: supportSubject,
      html: supportHtml,
      text: supportText,
    },
    customer: {
      subject: customerSubject,
      html: customerHtml,
      text: customerText,
    },
  };
}

/**
 * Builds escaped HTML and plain-text emails for the Contact page.
 */
export function buildContactEmail({ name, email, phone, reason, message }) {
  const subject = stripHeaderBreaks(`Contact Form: ${reason}`);
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8">
        <style>
            body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1a1a1a; margin: 0; padding: 0; }
            .container { max-width: 600px; margin: 0 auto; padding: 40px 20px; }
            .logo { margin-bottom: 40px; }
            .logo img { height: 60px; width: auto; }
            .header { margin-bottom: 32px; }
            .header h1 { font-size: 24px; font-weight: 900; text-transform: uppercase; letter-spacing: -0.02em; margin: 0; }
            .section { margin-bottom: 32px; padding: 24px; background: #f9f9f9; border-radius: 16px; border: 1px solid #efefef; }
            .section-title { font-size: 10px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.2em; color: #999; margin-bottom: 12px; }
            .detail-row { margin-bottom: 8px; font-size: 14px; }
            .detail-label { font-weight: 700; color: #666; width: 80px; display: inline-block; }
            .message-box { font-size: 15px; color: #333; white-space: pre-wrap; }
            .footer { margin-top: 40px; font-size: 12px; color: #999; border-top: 1px solid #efefef; padding-top: 24px; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="logo">
                <img src="${LOGO_URL}" alt="Novara Labs">
            </div>
            
            <div class="header">
                <h1>Contact Message</h1>
            </div>

            <div class="section">
                <div class="section-title">Inquiry Details</div>
                <div class="detail-row"><span class="detail-label">Reason:</span> ${escapeHtml(reason)}</div>
            </div>

            <div class="section">
                <div class="section-title">Sender Info</div>
                <div class="detail-row"><span class="detail-label">Name:</span> ${escapeHtml(name)}</div>
                <div class="detail-row"><span class="detail-label">Email:</span> ${escapeHtml(email)}</div>
                ${phone ? `<div class="detail-row"><span class="detail-label">Phone:</span> ${escapeHtml(phone)}</div>` : ''}
            </div>

            <div class="section">
                <div class="section-title">Message</div>
                <div class="message-box">${escapeHtml(message)}</div>
            </div>

            <div class="footer">
                &copy; ${new Date().getFullYear()} Novara Labs. All rights reserved.<br>
                High-performance research compounds.
            </div>
        </div>
    </body>
    </html>
  `;
  const text = `Contact Form: ${reason}\n\nFrom: ${name} (${email})\n${phone ? `Phone: ${phone}\n` : ''}Message: ${message}`;
  return { subject, html, text };
}

/**
 * Builds escaped HTML and plain-text emails for the Product Inquiry modal.
 */
export function buildInquiryEmail({ product, name, email, phone, message }) {
  const subject = stripHeaderBreaks(`Product inquiry: ${product.name}`);
  const safeSlug = product.slug ? encodeURIComponent(String(product.slug)) : '';
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8">
        <style>
            body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1a1a1a; margin: 0; padding: 0; }
            .container { max-width: 600px; margin: 0 auto; padding: 40px 20px; }
            .logo { margin-bottom: 40px; }
            .logo img { height: 60px; width: auto; }
            .header { margin-bottom: 32px; }
            .header h1 { font-size: 24px; font-weight: 900; text-transform: uppercase; letter-spacing: -0.02em; margin: 0; }
            .section { margin-bottom: 32px; padding: 24px; background: #f9f9f9; border-radius: 16px; border: 1px solid #efefef; }
            .section-title { font-size: 10px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.2em; color: #999; margin-bottom: 12px; }
            .detail-row { margin-bottom: 8px; font-size: 14px; }
            .detail-label { font-weight: 700; color: #666; width: 80px; display: inline-block; }
            .message-box { font-size: 15px; color: #333; white-space: pre-wrap; }
            .footer { margin-top: 40px; font-size: 12px; color: #999; border-top: 1px solid #efefef; padding-top: 24px; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="logo">
                <img src="${LOGO_URL}" alt="Novara Labs">
            </div>
            
            <div class="header">
                <h1>Product Inquiry</h1>
            </div>

            <div class="section">
                <div class="section-title">Product Details</div>
                <div class="detail-row"><span class="detail-label">Name:</span> ${escapeHtml(product.name)}</div>
                ${product.series ? `<div class="detail-row"><span class="detail-label">Series:</span> ${escapeHtml(product.series)}</div>` : ''}
                ${product.price ? `<div class="detail-row"><span class="detail-label">Price:</span> ${escapeHtml(product.price)}</div>` : ''}
                ${safeSlug ? `<div class="detail-row"><span class="detail-label">Link:</span> <a href="https://novaralabs.eu/peptides/${safeSlug}" style="color: #ff6b00; text-decoration: none;">View on site</a></div>` : ''}
            </div>

            <div class="section">
                <div class="section-title">Customer Info</div>
                <div class="detail-row"><span class="detail-label">Name:</span> ${escapeHtml(name)}</div>
                <div class="detail-row"><span class="detail-label">Email:</span> ${escapeHtml(email)}</div>
                ${phone ? `<div class="detail-row"><span class="detail-label">Phone:</span> ${escapeHtml(phone)}</div>` : ''}
            </div>

            <div class="section">
                <div class="section-title">Message</div>
                <div class="message-box">${escapeHtml(message)}</div>
            </div>

            <div class="footer">
                &copy; ${new Date().getFullYear()} Novara Labs. All rights reserved.<br>
                High-performance research compounds.
            </div>
        </div>
    </body>
    </html>
  `;
  const text = `Product Inquiry: ${product.name}\n\nCustomer: ${name} (${email})\n${phone ? `Phone: ${phone}\n` : ''}Message: ${message}`;
  return { subject, html, text };
}
