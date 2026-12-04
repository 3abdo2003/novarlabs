import {
  AsYouType,
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  validatePhoneNumberLength,
  type CountryCode,
} from 'libphonenumber-js/max';

export type { CountryCode };

export interface CountryOption {
  country: CountryCode;
  name: string;
  callingCode: string;
  flag: string;
  aliases: string[];
}

export interface PhoneContext {
  country?: CountryCode;
  callingCode?: string;
  /** Keep the selected country for national digits instead of detecting another one. */
  lockCountry?: boolean;
}

export interface PhoneSnapshot {
  country: CountryCode | undefined;
  callingCode: string;
  display: string;
  /** E.164 when the number is valid, otherwise empty. */
  e164: string;
  hasInput: boolean;
  invalidCountryCode: boolean;
  suggestions: CountryCode[];
  lengthInput: string;
  lengthCountry?: CountryCode;
  /** Digits of the raw value that were moved into the country calling code. */
  consumedDigits: number;
}

const ALIASES: Partial<Record<CountryCode, string[]>> = {
  GB: ['uk', 'britain', 'england'],
  US: ['usa', 'america'],
  AE: ['uae', 'emirates', 'dubai'],
  SA: ['ksa'],
  RU: ['russia'],
};

const SUGGESTION_PRIORITY = ['US', 'CA', 'GB', 'EG', 'AE', 'SA', 'DE', 'FR'];
const MAX_DIGITS = 18;

const regionNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

let optionsCache: CountryOption[] | null = null;
let callingCodeMap: Map<string, CountryCode[]> | null = null;

function ensureIndexes(): void {
  if (optionsCache && callingCodeMap) return;
  const map = new Map<string, CountryCode[]>();
  const options: CountryOption[] = getCountries().map((country) => {
    const callingCode = String(getCountryCallingCode(country));
    const list = map.get(callingCode);
    if (list) list.push(country);
    else map.set(callingCode, [country]);
    return {
      country,
      name: countryName(country),
      callingCode,
      flag: flagEmoji(country),
      aliases: ALIASES[country] || [],
    };
  });
  options.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  optionsCache = options;
  callingCodeMap = map;
}

export function countryName(country: CountryCode): string {
  return regionNames?.of(country) || country;
}

export function flagEmoji(country: CountryCode): string {
  return country
    .toUpperCase()
    .replace(/./g, (char) => String.fromCodePoint(127397 + char.charCodeAt(0)));
}

export function callingCodeOf(country: CountryCode): string {
  return String(getCountryCallingCode(country));
}

export function getCountryOptions(): CountryOption[] {
  ensureIndexes();
  return optionsCache || [];
}

export function countriesForCallingCode(callingCode: string): CountryCode[] {
  ensureIndexes();
  return callingCodeMap?.get(callingCode) || [];
}

export function orderCountrySuggestions(countries: CountryCode[]): CountryCode[] {
  return [...countries].sort((a, b) => {
    const left = SUGGESTION_PRIORITY.indexOf(a);
    const right = SUGGESTION_PRIORITY.indexOf(b);
    if (left !== -1 || right !== -1) {
      if (left === -1) return 1;
      if (right === -1) return -1;
      return left - right;
    }
    return countryName(a).localeCompare(countryName(b), 'en');
  });
}

export function filterCountries(query: string): CountryOption[] {
  const all = getCountryOptions();
  const q = query.trim().toLowerCase().replace(/^\+/, '');
  const filtered = q
    ? all.filter((option) => {
        const haystack = [option.name, option.country, ...option.aliases].join(' ').toLowerCase();
        return haystack.includes(q) || option.callingCode.startsWith(q);
      })
    : all;

  if (q) return filtered;
  return [
    ...filtered.filter((option) => option.country === 'EG'),
    ...filtered.filter((option) => option.country !== 'EG'),
  ];
}

export function matchCallingCode(
  digits: string,
):
  | { status: 'partial' }
  | { status: 'invalid' }
  | { status: 'exact'; callingCode: string; nationalDigits: string } {
  ensureIndexes();
  if (!digits) return { status: 'partial' };
  let partial = false;
  for (const code of callingCodeMap?.keys() || []) {
    if (digits.startsWith(code)) {
      return {
        status: 'exact',
        callingCode: code,
        nationalDigits: digits.slice(code.length),
      };
    }
    if (code.startsWith(digits)) partial = true;
  }
  return partial ? { status: 'partial' } : { status: 'invalid' };
}

function resolveCountry(callingCode: string, detected: CountryCode | undefined): CountryCode | undefined {
  // +44 is the United Kingdom for callers. Crown dependencies share the code,
  // but the field should not present them as a different country.
  if (callingCode === '44') return 'GB';
  const options = countriesForCallingCode(callingCode);
  if (detected && options.includes(detected)) return detected;
  if (options.length === 1) return options[0];
  return undefined;
}

function emptySnapshot(country: CountryCode): PhoneSnapshot {
  return {
    country,
    callingCode: callingCodeOf(country),
    display: '',
    e164: '',
    hasInput: false,
    invalidCountryCode: false,
    suggestions: [],
    lengthInput: '',
    consumedDigits: 0,
  };
}

function toE164(input: string, country?: CountryCode): string {
  if (!input) return '';
  const parsed = country ? parsePhoneNumberFromString(input, country) : parsePhoneNumberFromString(input);
  return parsed?.isValid() ? parsed.number : '';
}

/**
 * Format national digits with the country's conventions.
 * Digits already typed are preserved; separators are the only characters added.
 */
export function formatNationalDisplay(country: CountryCode, digits: string): string {
  if (!digits) return '';

  const localFormatted = new AsYouType(country).input(digits);
  if (localFormatted.replace(/\D/g, '') !== digits) return digits;
  if (localFormatted !== digits) return localFormatted;

  const callingCode = callingCodeOf(country);
  const international = new AsYouType().input(`+${callingCode}${digits}`);
  const prefix = `+${callingCode}`;
  if (!international.startsWith(prefix)) return localFormatted;
  const rest = international.slice(prefix.length).trim();
  if (rest.replace(/\D/g, '') !== digits) return localFormatted;
  return rest || localFormatted;
}

function nationalSnapshot(
  country: CountryCode | undefined,
  callingCode: string,
  digits: string,
  consumedDigits: number,
): PhoneSnapshot {
  if (!digits) {
    return {
      country,
      callingCode: country ? callingCodeOf(country) : callingCode,
      display: '',
      e164: '',
      hasInput: true,
      invalidCountryCode: false,
      suggestions: country ? [] : orderCountrySuggestions(countriesForCallingCode(callingCode)),
      lengthInput: `+${callingCode}`,
      consumedDigits,
    };
  }

  if (country) {
    return {
      country,
      callingCode: callingCodeOf(country),
      display: formatNationalDisplay(country, digits),
      e164: toE164(digits, country),
      hasInput: true,
      invalidCountryCode: false,
      suggestions: [],
      lengthInput: digits,
      lengthCountry: country,
      consumedDigits,
    };
  }

  const formatter = new AsYouType();
  const international = formatter.input(`+${callingCode}${digits}`);
  const detected = resolveCountry(callingCode, formatter.getCountry());
  if (detected) {
    return nationalSnapshot(detected, callingCode, digits, consumedDigits);
  }

  const prefix = `+${callingCode}`;
  const rest = international.startsWith(prefix) ? international.slice(prefix.length).trim() : digits;
  const display = rest.replace(/\D/g, '') === digits ? rest : digits;
  return {
    country: undefined,
    callingCode,
    display,
    e164: toE164(`+${callingCode}${digits}`),
    hasInput: true,
    invalidCountryCode: false,
    suggestions: orderCountrySuggestions(countriesForCallingCode(callingCode)),
    lengthInput: `+${callingCode}${digits}`,
    consumedDigits,
  };
}

export function interpretPhoneInput(raw: string, ctx: PhoneContext = {}): PhoneSnapshot {
  const trimmed = raw.trim();
  const startsWithPlus = trimmed.startsWith('+');
  const rawDigits = trimmed.replace(/\D/g, '').slice(0, MAX_DIGITS);
  const international = startsWithPlus || rawDigits.startsWith('00');

  if (!international) {
    if (!rawDigits) {
      if (ctx.lockCountry && ctx.country) return emptySnapshot(ctx.country);
      return emptySnapshot('EG');
    }

    let country = ctx.country;
    let callingCode = country ? callingCodeOf(country) : ctx.callingCode || '';

    const shared =
      Boolean(callingCode) &&
      countriesForCallingCode(callingCode).length > 1 &&
      callingCode !== '44';

    if (!ctx.lockCountry && shared) {
      const detector = new AsYouType();
      detector.input(`+${callingCode}${rawDigits}`);
      country = resolveCountry(callingCode, detector.getCountry());
    }

    if (!callingCode) {
      country = country || 'EG';
      callingCode = callingCodeOf(country);
    }

    return nationalSnapshot(country, callingCode, rawDigits, 0);
  }

  const iddDigits = !startsWithPlus && rawDigits.startsWith('00') ? 2 : 0;
  const digits = iddDigits ? rawDigits.slice(2) : rawDigits;

  if (!digits) {
    return {
      country: undefined,
      callingCode: '',
      display: '+',
      e164: '',
      hasInput: true,
      invalidCountryCode: false,
      suggestions: [],
      lengthInput: '+',
      consumedDigits: 0,
    };
  }

  const match = matchCallingCode(digits);
  if (match.status === 'invalid') {
    return {
      country: undefined,
      callingCode: '',
      display: `+${digits}`,
      e164: '',
      hasInput: true,
      invalidCountryCode: true,
      suggestions: [],
      lengthInput: `+${digits}`,
      consumedDigits: 0,
    };
  }

  if (match.status === 'partial') {
    return {
      country: undefined,
      callingCode: '',
      display: `+${digits}`,
      e164: '',
      hasInput: true,
      invalidCountryCode: false,
      suggestions: [],
      lengthInput: `+${digits}`,
      consumedDigits: 0,
    };
  }

  return nationalSnapshot(
    resolveCountry(match.callingCode, new AsYouType().input(`+${match.callingCode}${match.nationalDigits}`) && undefined),
    match.callingCode,
    match.nationalDigits,
    iddDigits + match.callingCode.length,
  );
}
