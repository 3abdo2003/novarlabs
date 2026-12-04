import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { safeStr } from './security.js';

let cachedCatalog = null;

/**
 * Parses a price string like "6,500 L.E" or "12,000L.E" into a finite number.
 */
export function parsePrice(value) {
  if (typeof value !== 'string' || !value) return null;
  const clean = value
    .replace(/,/g, '')
    .replace(/L\.E/gi, '')
    .replace(/€/gi, '')
    .replace(/\s+/g, '');
  const match = clean.match(/^(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Formats an integer/float amount in Egyptian Pounds consistently.
 */
export function formatPriceEG(amount) {
  return `${Number(amount).toLocaleString('en-US')} L.E`;
}

/**
 * Extracts the array literal assigned to `export const peptides` in products.ts
 * without requiring TypeScript compilation at serverless runtime.
 */
function extractPeptidesArrayLiteral(tsSource) {
  const marker = tsSource.match(/export\s+const\s+peptides(?:\s*:\s*[^=]+)?\s*=\s*\[/);
  if (!marker || marker.index == null) {
    throw new Error('Could not locate peptides catalog array in products.ts');
  }

  const startIdx = marker.index + marker[0].length - 1;
  let depth = 0;
  let inString = null;
  let escaped = false;

  for (let i = startIdx; i < tsSource.length; i += 1) {
    const ch = tsSource[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inString = ch;
      continue;
    }

    if (ch === '/' && tsSource[i + 1] === '/') {
      const newlineIdx = tsSource.indexOf('\n', i + 2);
      if (newlineIdx === -1) break;
      i = newlineIdx;
      continue;
    }

    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return tsSource.slice(startIdx, i + 1);
      }
    }
  }

  throw new Error('Unterminated peptides catalog array in products.ts');
}

/**
 * Loads and caches the authoritative product catalog directly from products.ts.
 */
export function getCatalog() {
  if (cachedCatalog) return cachedCatalog;

  const productsUrl = new URL('../../products.ts', import.meta.url);
  const productsPath = fileURLToPath(productsUrl);
  const source = fs.readFileSync(productsPath, 'utf8');
  const arrayLiteral = extractPeptidesArrayLiteral(source);
  const parsed = vm.runInNewContext(`(${arrayLiteral})`, Object.create(null));

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Parsed product catalog is empty or invalid');
  }

  cachedCatalog = parsed;
  return cachedCatalog;
}

/**
 * Validates submitted cart items against the authoritative catalog and computes
 * verified unit prices, subtotals, shippingCost, and total on the server.
 */
export function validateAndPriceOrderItems(rawItems, region = 'EG', catalog = getCatalog()) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { ok: false, error: 'Cart is empty' };
  }
  if (rawItems.length > 50) {
    return { ok: false, error: 'Too many line items in order' };
  }
  if (region !== 'EG') {
    return { ok: false, error: 'Orders are enabled for Egypt only' };
  }

  const bySlug = new Map(catalog.map((p) => [p.slug, p]));
  const normalizedItems = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'Invalid item entry' };
    }

    const slug = safeStr(raw.slug, 100);
    const product = bySlug.get(slug);
    if (!product) {
      return { ok: false, error: `Unknown product: ${slug || 'missing slug'}` };
    }

    const qtyNum = Number(raw.quantity);
    if (!Number.isInteger(qtyNum) || qtyNum < 1 || qtyNum > 99) {
      return { ok: false, error: `Invalid quantity for ${product.name}` };
    }

    const requestedSize = safeStr(raw.size, 80);
    let verifiedSize = '';
    let verifiedPriceStr = '';

    if (Array.isArray(product.sizesEG) && product.sizesEG.length > 0) {
      if (!requestedSize) {
        return { ok: false, error: `Size selection is required for ${product.name}` };
      }
      const variant = product.sizesEG.find((v) => v.size === requestedSize);
      if (!variant) {
        return { ok: false, error: `Invalid size "${requestedSize}" for ${product.name}` };
      }
      verifiedSize = variant.size;
      verifiedPriceStr = variant.price;
    } else {
      if (requestedSize && requestedSize !== product.size) {
        return { ok: false, error: `Invalid size "${requestedSize}" for ${product.name}` };
      }
      verifiedSize = product.size;
      verifiedPriceStr = product.priceEG;
    }

    const unitPrice = parsePrice(verifiedPriceStr);
    if (unitPrice == null || unitPrice <= 0) {
      return { ok: false, error: `Catalog pricing error for ${product.name}` };
    }

    const subtotal = unitPrice * qtyNum;
    normalizedItems.push({
      slug: product.slug,
      name: product.name,
      series: product.series,
      size: verifiedSize,
      price: formatPriceEG(unitPrice),
      unitPrice,
      quantity: qtyNum,
      subtotal,
    });
  }

  const subtotal = normalizedItems.reduce((sum, item) => sum + item.subtotal, 0);
  const shippingCost = 0; // Confirmed by support after order placement
  const total = subtotal + shippingCost;

  return {
    ok: true,
    items: normalizedItems,
    subtotal,
    shippingCost,
    total,
  };
}
