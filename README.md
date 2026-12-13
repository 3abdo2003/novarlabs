# Novara Labs — Research Peptides Platform

Modern, resilient e-commerce & research catalog platform for **Novara Labs**, built with **React + TypeScript + Vite** and **Vercel Serverless Functions**, backed by **Google Sheets (`LockService`)**, **Microsoft Graph API (OAuth 2.0)**, and **Resend** fallback delivery.

---

## Key Features

* **Egypt-First & Worldwide Catalog (`/peptides`, `/peptides/:slug`):**
  * Defaults to **Egypt (`EG`)** pricing (`L.E`) with cart & Cash-on-Delivery checkout, while supporting **Worldwide** (`€`) product inquiries.
  * Responsive **2-column mobile grid** (`grid-cols-2 lg:grid-cols-4`) with multi-variant size selection (`10 mg / vial`, `20 mg / vial`, `50 mg / vial`, `100 mg / vial`).
* **Intelligent Worldwide Phone Input (`libphonenumber-js`):**
  * Egypt (`+20`) selected by default with searchable country selector, automatic `+` international code detection, cursor-preserving `AsYouType` formatting, and normalized **E.164** submission (`+201012345678`).
* **Zero-Lost-Order Checkout Pipeline (`/api/place-order`):**
  * **Server-side catalog & price verification** directly from `data/catalog.js` (never trusts client-submitted prices).
  * **Atomic idempotency** via `sessionStorage` `idempotencyKey` + Google Apps Script `LockService` (prevents duplicate orders on double-clicks, refreshes, or retries).
  * **Persistence before email:** Orders are recorded in Google Sheets *before* email dispatch so a transient email failure never erases an order.
* **Resilient Dual-Provider Email System (`Graph → Resend`):**
  * **Primary:** **Microsoft Graph API** (`/users/{MS_SENDER_EMAIL}/sendMail`) over HTTPS (port 443) using OAuth 2.0 Client Credentials with in-memory token caching.
  * **Fallback:** **Resend** HTTPS API with `Idempotency-Key` headers, triggered only on definitive Graph rejections (never on `UNKNOWN` timeouts to prevent duplicate emails).
  * **Automatic Retries & Manual Recovery:** ~5-minute Google Apps Script trigger + daily Vercel Cron backup (`/api/cron/retry-pending-emails`) with exponential backoff, lease locking, Resend delivery/bounce webhooks (`/api/webhooks/resend`), and a **Novara Orders** recovery menu inside Google Sheets.

---

## Architecture Overview

```mermaid
flowchart LR
  Client["React + Vite SPA (Checkout / Contact / Inquiry)"]
  OrderAPI["POST /api/place-order"]
  Sheets["Google Sheets + Apps Script (LockService)"]
  Graph["Microsoft Graph API (OAuth 2.0 Primary)"]
  Resend["Resend HTTPS API (Fallback + Alerts)"]
  Webhook["POST /api/webhooks/resend (Svix Verified)"]
  Retry["POST /api/cron/retry-pending-emails"]
  Trigger["GAS ~5-Min Trigger + Daily Vercel Cron"]

  Client -->|"Order + idempotencyKey"| OrderAPI
  OrderAPI -->|"1. Atomic createOrGetOrder"| Sheets
  OrderAPI -->|"2. Primary sendMail"| Graph
  OrderAPI -.->|"3. Fallback on definitive FAILED"| Resend
  OrderAPI -->|"4. Update email status"| Sheets
  Resend -->|"Delivered / Bounced"| Webhook
  Webhook --> Sheets
  Trigger -->|"Bearer CRON_SECRET"| Retry
  Retry -->|"Claim & retry Failed/Pending"| Sheets
  Retry --> Graph
  Retry -.-> Resend
```

---

## Project Structure

```text
├── api/
│   ├── _lib/
│   │   ├── alerts.js              # Optional non-PII operational webhook alerts
│   │   ├── catalog.js             # Server-side catalog & price/variant validation
│   │   ├── mailer.js              # Microsoft Graph OAuth2 primary + Resend fallback + Graph-down alerts
│   │   ├── security.js            # HTML escaping, input validation, rate limiting, structured logs
│   │   ├── sheets.js              # Server-to-server Google Apps Script client
│   │   └── templates.js           # Escaped HTML & plain-text email templates
│   ├── cron/
│   │   └── retry-pending-emails.js # CRON_SECRET-protected retry & manual-recovery worker
│   ├── webhooks/
│   │   └── resend.js              # Svix-verified Resend delivery/bounce webhook handler
│   ├── place-order.js             # Egypt checkout endpoint
│   ├── send-contact.js            # Contact form endpoint
│   └── send-inquiry.js            # Product inquiry endpoint
├── components/                    # Navbar, CartSidebar, PhoneInput, InquiryModal, etc.
├── context/                       # CartContext, RegionContext, MessageContext
├── data/
│   └── catalog.js                 # Single source of truth for products, sizes, and prices
├── google-apps-script/
│   └── Code.gs                    # Apps Script Web App (LockService, Orders/EmailEvents, 5-min trigger)
├── lib/
│   └── phone-utils.js             # Shared libphonenumber-js parser, formatter, and E.164 validator
├── pages/                         # Home, Peptides, PeptideDetail, Cart, Checkout, Contact, etc.
├── tests/
│   └── order-flow.test.mjs        # Automated test suite (node:test)
├── products.ts                    # Typed frontend catalog wrapper
├── vercel.json                    # Vercel build, rewrites, and daily Hobby backup cron
└── vite.config.ts                 # Vite configuration
```

---

## Environment Variables (Vercel Server-Side)

| Variable | Required | Description |
|---|---|---|
| `MS_TENANT_ID` | Yes (Primary) | Microsoft Entra Directory (tenant) ID |
| `MS_CLIENT_ID` | Yes (Primary) | Microsoft Entra Application (client) ID |
| `MS_CLIENT_SECRET` | Yes (Primary) | Microsoft Entra Client Secret value |
| `MS_SENDER_EMAIL` | Yes (Primary) | Verified sender mailbox (e.g. `support@novaralabs.eu`) |
| `RESEND_API_KEY` | Yes (Fallback) | Resend API key (`re_...`) |
| `FROM_EMAIL` | Yes | Verified sender address on `novaralabs.eu` |
| `TO_EMAIL` / `OWNER_EMAIL` | Yes | Support inbox (`support@novaralabs.eu`) |
| `GOOGLE_SHEETS_WEBHOOK_URL` | Yes | Deployed Google Apps Script Web App `/exec` URL |
| `GOOGLE_SHEETS_SECRET` | Yes | Shared secret matching Apps Script `Script Properties` |
| `CRON_SECRET` | Yes | Bearer token protecting `/api/cron/retry-pending-emails` |
| `RESEND_WEBHOOK_SECRET` | Recommended | Svix signing secret (`whsec_...`) for `/api/webhooks/resend` |
| `MAX_EMAIL_ATTEMPTS` | Optional | Max retry attempts before `Manual Review` (default: `5`) |
| `ALERT_WEBHOOK_URL` | Optional | Slack/Discord webhook URL for storage/retry alerts |

---

## Local Development & Testing

```bash
# 1. Install dependencies
npm install

# 2. Run automated test suite (17 tests)
node --test tests/order-flow.test.mjs

# 3. Type-check & production build
npx tsc --noEmit
npm run build

# 4. Run full local dev server (frontend + /api/*)
npm run dev
```

---

## Deployment Checklist

1. **Microsoft Entra & Exchange Online:** Register single-tenant app, grant Application `Mail.Send` with admin consent, and scope RBAC to `support@novaralabs.eu`.
2. **Google Sheets & Apps Script:** Paste `google-apps-script/Code.gs`, set `GOOGLE_SHEETS_SECRET`, `CRON_SECRET`, and `VERCEL_RETRY_URL` in Script Properties, run **Novara Orders → Initialize Sheets** and **Install 5-Minute Retry Trigger**, and deploy as a Web App.
3. **Resend & GoDaddy DNS:** Verify `novaralabs.eu` in Resend (DKIM/SPF) and configure `/api/webhooks/resend`.
4. **Vercel:** Add all environment variables above and deploy.
