import { getMailConfig, sendEmail, sendSmtpDownAlert } from './_lib/mailer.js';
import { buildInquiryEmail } from './_lib/templates.js';
import {
  checkRateLimit,
  getClientIp,
  isValidEmail,
  logStructured,
  safeStr,
} from './_lib/security.js';
import { validatePhoneInput } from '../lib/phone-utils.js';

export function createSendInquiryHandler(deps = {}) {
  const sendEmailFn = deps.sendEmail || sendEmail;
  const getEnv = deps.getEnv || (() => process.env);

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }

    const ip = getClientIp(req);
    const rate = checkRateLimit(`send-inquiry:${ip}`, { windowMs: 60_000, max: 10 });
    if (!rate.allowed) {
      return res.status(429).json({ success: false, error: 'Too many requests. Please try again later.' });
    }

    const body = req.body || {};
    const name = safeStr(body.name, 100);
    const email = safeStr(body.email, 100);
    const phoneRaw = safeStr(body.phone, 50);
    const message = safeStr(body.message, 3000);
    const productRaw = body.product || {};
    const product = {
      name: safeStr(productRaw.name, 150),
      slug: safeStr(productRaw.slug, 100),
      series: safeStr(productRaw.series, 80),
      price: safeStr(productRaw.price, 60),
    };

    if (!name || !email || !message || !product.name) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'Invalid email address' });
    }

    const phoneValidation = validatePhoneInput(phoneRaw, 'EG', { required: false });
    if (!phoneValidation.valid) {
      return res.status(400).json({ success: false, error: phoneValidation.error });
    }
    const phone = phoneValidation.e164 || '';

    const env = getEnv();
    const mailConfig = getMailConfig(env);
    if (!mailConfig.hasSmtp && !mailConfig.hasResend) {
      return res.status(500).json({ success: false, error: 'Email transport is not configured on the server.' });
    }

    const emailContent = buildInquiryEmail({ product, name, email, phone, message });
    const result = await sendEmailFn(
      {
        to: mailConfig.ownerEmail,
        replyTo: email,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
      },
      { env, fetchImpl: deps.fetchImpl, nodemailerImpl: deps.nodemailerImpl },
    );

    if (result.outcome !== 'ACCEPTED') {
      logStructured('error', {
        stage: 'send_inquiry',
        errorCategory: result.errorCategory || 'SEND_FAILED',
        message: result.errorMessage,
      });
      return res.status(500).json({ success: false, error: 'Failed to send email' });
    }

    if (result.usedFallback) {
      try {
        await sendSmtpDownAlert(
          {
            context: 'Product Inquiry',
            primaryErrorCategory: result.primaryErrorCategory,
            primaryErrorMessage: result.primaryErrorMessage,
          },
          { env, fetchImpl: deps.fetchImpl },
        );
      } catch {
        // non-blocking
      }
    }

    return res.json({ success: true });
  };
}

export default createSendInquiryHandler();
