import {
  AsYouType,
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  validatePhoneNumberLength,
} from 'libphonenumber-js';

let cachedCountries = null;

function countryCodeToFlag(code) {
  if (!code || code.length !== 2) return '🌐';
  return code
    .toUpperCase()
    .replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0)));
}

function getCountryDisplayName(code, displayNames) {
  try {
    return displayNames ? displayNames.of(code) || code : code;
  } catch {
    return code;
  }
}

/**
 * Returns the full list of supported countries with Egypt (+20) pinned first.
 */
export function getCountriesList() {
  if (cachedCountries) return cachedCountries;

  let displayNames = null;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
    }
  } catch {
    displayNames = null;
  }

  const all = getCountries().map((code) => ({
    code,
    name: getCountryDisplayName(code, displayNames),
    callingCode: `+${getCountryCallingCode(code)}`,
    flag: countryCodeToFlag(code),
  }));

  all.sort((a, b) => {
    if (a.code === 'EG') return -1;
    if (b.code === 'EG') return 1;
    return a.name.localeCompare(b.name);
  });

  cachedCountries = all;
  return cachedCountries;
}

export function getCountryByCode(code) {
  const list = getCountriesList();
  return list.find((c) => c.code === code) || list[0];
}

/**
 * Strips formatting characters while preserving a leading '+' and digits.
 */
export function normalizeDialChars(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits && hasPlus) return '+';
  return hasPlus ? `+${digits}` : digits;
}

// Primary countries for calling codes that also cover small territories/dependencies.
// Note: '1' (NANP) is intentionally excluded so +1 does not prematurely pick US vs CA.
const PRIMARY_COUNTRY_FOR_CALLING_CODE = {
  '44': 'GB',
  '61': 'AU',
  '39': 'IT',
  '47': 'NO',
  '358': 'FI',
  '212': 'MA',
  '262': 'RE',
};

/**
 * Detects country from a '+' international prefix without ever misinterpreting
 * local numbers (like 01012345678 in Egypt) as international prefixes.
 */
export function detectCountryFromInput(rawInput, currentCountry = 'EG') {
  const normalized = normalizeDialChars(rawInput);
  if (!normalized.startsWith('+')) {
    return {
      country: currentCountry,
      callingCode: null,
      ambiguousCountries: [],
    };
  }

  const digits = normalized.slice(1);
  if (!digits) {
    return {
      country: currentCountry,
      callingCode: null,
      ambiguousCountries: [],
    };
  }

  const formatter = new AsYouType();
  formatter.input(normalized);
  const detectedCountry = formatter.getCountry();
  const detectedCallingCode = formatter.getCallingCode();

  if (detectedCountry) {
    return {
      country: detectedCountry,
      callingCode: detectedCallingCode ? `+${detectedCallingCode}` : null,
      ambiguousCountries: [],
    };
  }

  if (detectedCallingCode && PRIMARY_COUNTRY_FOR_CALLING_CODE[detectedCallingCode]) {
    return {
      country: PRIMARY_COUNTRY_FOR_CALLING_CODE[detectedCallingCode],
      callingCode: `+${detectedCallingCode}`,
      ambiguousCountries: [],
    };
  }

  // Handle shared calling codes (e.g., +1 NANP) without prematurely guessing a country
  if (detectedCallingCode) {
    const matches = getCountriesList().filter((c) => c.callingCode === `+${detectedCallingCode}`);
    return {
      country: currentCountry,
      callingCode: `+${detectedCallingCode}`,
      ambiguousCountries: matches.slice(0, 6),
    };
  }

  return {
    country: currentCountry,
    callingCode: null,
    ambiguousCountries: [],
  };
}

/**
 * Formats a phone number smoothly as the user types using AsYouType.
 */
export function formatPhoneAsYouType(rawInput, selectedCountry = 'EG') {
  const normalized = normalizeDialChars(rawInput);
  if (!normalized) return '';
  if (normalized === '+') return '+';

  const isInternational = normalized.startsWith('+');
  const formatter = new AsYouType(isInternational ? undefined : selectedCountry);
  return formatter.input(normalized);
}

/**
 * Validates and normalizes a phone number into E.164 format using libphonenumber-js.
 * Distinguishes empty, incomplete, invalid country code, invalid length, and invalid number.
 */
export function validatePhoneInput(rawInput, selectedCountry = 'EG', { required = true } = {}) {
  const normalized = normalizeDialChars(rawInput);
  const digits = normalized.replace(/\D/g, '');

  if (!normalized || (!digits && normalized !== '+')) {
    if (!required) {
      return { valid: true, status: 'empty', error: null, e164: '' };
    }
    return {
      valid: false,
      status: 'empty',
      error: 'Please enter your phone number.',
      e164: null,
    };
  }

  const startsWithPlus = normalized.startsWith('+');
  if (startsWithPlus && digits.length === 0) {
    return {
      valid: false,
      status: 'incomplete',
      error: 'This number appears to be incomplete.',
      e164: null,
    };
  }

  if (startsWithPlus) {
    const detection = detectCountryFromInput(normalized, selectedCountry);
    // Once at least 3 digits follow '+' without any recognized calling code, flag invalid country code
    if (!detection.callingCode && digits.length >= 3) {
      return {
        valid: false,
        status: 'invalid_country_code',
        error: "We couldn't recognize this country code.",
        e164: null,
      };
    }
  }

  const parseCountry = startsWithPlus ? undefined : selectedCountry;
  const parsed = parsePhoneNumberFromString(normalized, parseCountry);
  const targetCountryCode = parsed?.country || (startsWithPlus ? undefined : selectedCountry);
  const countryName = targetCountryCode ? getCountryByCode(targetCountryCode).name : 'this country';

  const lengthStatus = validatePhoneNumberLength(normalized, parseCountry);
  if (lengthStatus === 'INVALID_COUNTRY') {
    return {
      valid: false,
      status: 'invalid_country_code',
      error: "We couldn't recognize this country code.",
      e164: null,
    };
  }

  if (lengthStatus === 'TOO_SHORT') {
    return {
      valid: false,
      status: digits.length <= 7 ? 'incomplete' : 'invalid_length',
      error:
        digits.length <= 7
          ? 'This number appears to be incomplete.'
          : `This number has too few digits for ${countryName}.`,
      e164: null,
    };
  }

  if (lengthStatus === 'TOO_LONG' || lengthStatus === 'INVALID_LENGTH') {
    return {
      valid: false,
      status: 'invalid_length',
      error: `This number has too many digits for ${countryName}.`,
      e164: null,
    };
  }

  if (lengthStatus === 'NOT_A_NUMBER' || !parsed) {
    return {
      valid: false,
      status: 'invalid',
      error: 'Please check the phone number and try again.',
      e164: null,
    };
  }

  if (!parsed.isPossible() || !parsed.isValid()) {
    return {
      valid: false,
      status: 'invalid',
      error: `Please check the phone number for ${countryName} and try again.`,
      e164: null,
    };
  }

  return {
    valid: true,
    status: 'valid',
    error: null,
    e164: parsed.number,
    country: parsed.country || selectedCountry,
    countryCallingCode: `+${parsed.countryCallingCode}`,
    formattedNational: parsed.formatNational(),
    formattedInternational: parsed.formatInternational(),
  };
}
