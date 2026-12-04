import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  detectCountryFromInput,
  formatPhoneAsYouType,
  getCountriesList,
  getCountryByCode,
  validatePhoneInput,
} from '../lib/phone-utils.js';

export interface CountryOption {
  code: string;
  name: string;
  callingCode: string;
  flag: string;
}

export interface PhoneInputProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (rawValue: string, meta: { e164: string | null; valid: boolean; country: string; error: string | null }) => void;
  required?: boolean;
  showError?: boolean;
  defaultCountry?: string;
  surface?: 'gray' | 'white';
  placeholder?: string;
}

function countDialTokensBeforeCursor(str: string, cursorPos: number): number {
  let count = 0;
  for (let i = 0; i < Math.min(cursorPos, str.length); i += 1) {
    const ch = str[i];
    if ((ch >= '0' && ch <= '9') || (ch === '+' && i === 0)) {
      count += 1;
    }
  }
  return count;
}

function findCursorPosForDialTokens(str: string, tokenCount: number): number {
  if (tokenCount <= 0) return 0;
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if ((ch >= '0' && ch <= '9') || (ch === '+' && i === 0)) {
      count += 1;
      if (count >= tokenCount) {
        return i + 1;
      }
    }
  }
  return str.length;
}

const PhoneInput: React.FC<PhoneInputProps> = ({
  id,
  name = 'phone',
  value,
  onChange,
  required = true,
  showError = false,
  defaultCountry = 'EG',
  surface = 'gray',
  placeholder,
}) => {
  const countries = useMemo(() => getCountriesList(), []);
  const [selectedCountry, setSelectedCountry] = useState<string>(defaultCountry);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [touched, setTouched] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeCountry = useMemo(() => getCountryByCode(selectedCountry), [selectedCountry]);

  const detection = useMemo(
    () => detectCountryFromInput(value, selectedCountry),
    [value, selectedCountry],
  );

  const validation = useMemo(
    () => validatePhoneInput(value, selectedCountry, { required }),
    [value, selectedCountry, required],
  );

  const filteredCountries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return countries;
    return countries.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.callingCode.includes(q) ||
        (q === 'uk' && c.code === 'GB') ||
        (q === 'uae' && c.code === 'AE') ||
        (q === 'usa' && c.code === 'US'),
    );
  }, [countries, searchQuery]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Focus search input when dropdown opens
  useEffect(() => {
    if (isDropdownOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    } else {
      setSearchQuery('');
    }
  }, [isDropdownOpen]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const prevCursor = e.target.selectionStart ?? raw.length;
    const tokensBefore = countDialTokensBeforeCursor(raw, prevCursor);

    const detected = detectCountryFromInput(raw, selectedCountry);
    const nextCountry = detected.country || selectedCountry;
    if (nextCountry !== selectedCountry) {
      setSelectedCountry(nextCountry);
    }

    const formatted = formatPhoneAsYouType(raw, nextCountry);
    const nextValidation = validatePhoneInput(formatted, nextCountry, { required });

    onChange(formatted, {
      e164: nextValidation.e164,
      valid: nextValidation.valid,
      country: nextValidation.country || nextCountry,
      error: nextValidation.error,
    });

    requestAnimationFrame(() => {
      if (!inputRef.current) return;
      const nextCursor = findCursorPosForDialTokens(formatted, tokensBefore);
      try {
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // ignore selection errors on unsupported inputs
      }
    });
  };

  const handleSelectCountry = (country: CountryOption) => {
    setSelectedCountry(country.code);
    setIsDropdownOpen(false);

    // If the user already typed a '+' prefix, swap it to the newly chosen calling code
    let nextValue = value;
    if (value.trim().startsWith('+')) {
      const rest = value.replace(/^\+\d*\s*/, '');
      nextValue = rest ? formatPhoneAsYouType(`${country.callingCode} ${rest}`, country.code) : `${country.callingCode} `;
    } else if (value.trim()) {
      nextValue = formatPhoneAsYouType(value, country.code);
    }

    const nextValidation = validatePhoneInput(nextValue, country.code, { required });
    onChange(nextValue, {
      e164: nextValidation.e164,
      valid: nextValidation.valid,
      country: nextValidation.country || country.code,
      error: nextValidation.error,
    });
    inputRef.current?.focus();
  };

  const shouldDisplayError = (touched || showError) && !validation.valid && Boolean(validation.error);
  const shouldDisplayValid = validation.valid && validation.status === 'valid';

  const bgClass = surface === 'white' ? 'bg-white' : 'bg-gray-50';
  const borderClass = shouldDisplayError
    ? 'border-red-400 focus-within:border-red-500'
    : 'border-gray-200 focus-within:border-orange-500';

  const effectivePlaceholder =
    placeholder || (activeCountry.code === 'EG' ? '010 1234 5678' : 'Phone number');

  return (
    <div ref={containerRef} className="relative">
      <div
        className={`flex items-center w-full ${bgClass} border ${borderClass} rounded-xl transition-colors`}
      >
        <button
          type="button"
          onClick={() => setIsDropdownOpen((prev) => !prev)}
          aria-label="Select country dialing code"
          aria-expanded={isDropdownOpen}
          className="flex items-center gap-1.5 pl-3.5 pr-2.5 py-3.5 text-sm font-semibold text-gray-800 hover:text-black border-r border-gray-200/80 flex-shrink-0 focus:outline-none"
        >
          <span className="text-base leading-none" aria-hidden="true">
            {activeCountry.flag}
          </span>
          <span className="text-xs font-bold text-gray-700">{activeCountry.callingCode}</span>
          <ChevronDown size={14} className={`text-gray-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
        </button>

        <input
          ref={inputRef}
          id={id}
          name={name}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={value}
          onChange={handleTextChange}
          onBlur={() => setTouched(true)}
          placeholder={effectivePlaceholder}
          aria-invalid={shouldDisplayError}
          className="w-full bg-transparent px-3.5 py-3.5 text-sm font-medium text-gray-900 placeholder:text-gray-300 focus:outline-none min-w-0"
        />

        {shouldDisplayValid && (
          <div className="pr-3 text-emerald-600 flex-shrink-0" title={`Valid (${validation.e164})`}>
            <CheckCircle2 size={16} />
          </div>
        )}
        {shouldDisplayError && (
          <div className="pr-3 text-red-500 flex-shrink-0">
            <AlertCircle size={16} />
          </div>
        )}
      </div>

      {/* Ambiguous calling code suggestion pills (e.g. +1 US / Canada) */}
      {detection.ambiguousCountries.length > 0 && !isDropdownOpen && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold text-gray-400">Select region for {detection.callingCode}:</span>
          {detection.ambiguousCountries.slice(0, 4).map((c) => (
            <button
              key={c.code}
              type="button"
              onClick={() => handleSelectCountry(c)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                selectedCountry === c.code
                  ? 'bg-orange-50 border-orange-300 text-orange-600'
                  : 'bg-gray-50 border-gray-200 text-gray-600 hover:border-gray-300'
              }`}
            >
              {c.flag} {c.code}
            </button>
          ))}
        </div>
      )}

      {/* Searchable country dropdown */}
      {isDropdownOpen && (
        <div className="absolute left-0 right-0 mt-2 bg-white border border-gray-200 rounded-xl shadow-2xl z-50 overflow-hidden">
          <div className="p-2.5 border-b border-gray-100 flex items-center gap-2 bg-gray-50">
            <Search size={14} className="text-gray-400 ml-1 flex-shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search country or +code (e.g. Egypt, UK, +971)..."
              className="w-full bg-transparent text-xs font-medium text-gray-800 placeholder:text-gray-400 focus:outline-none py-1"
            />
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-gray-50">
            {filteredCountries.length === 0 ? (
              <div className="px-4 py-3 text-xs text-gray-400 text-center">No matching countries</div>
            ) : (
              filteredCountries.map((country) => (
                <button
                  key={country.code}
                  type="button"
                  onClick={() => handleSelectCountry(country)}
                  className={`w-full flex items-center justify-between px-4 py-2.5 text-left text-xs hover:bg-orange-50/60 transition-colors ${
                    country.code === selectedCountry ? 'bg-orange-50 text-orange-600 font-bold' : 'text-gray-800 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="text-base leading-none flex-shrink-0">{country.flag}</span>
                    <span className="truncate">{country.name}</span>
                  </span>
                  <span className="text-[11px] font-bold text-gray-400 ml-3 flex-shrink-0">
                    {country.callingCode}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {shouldDisplayError && (
        <p className="mt-1.5 ml-1 text-xs font-medium text-red-500" role="alert">
          {validation.error}
        </p>
      )}
    </div>
  );
};

export default PhoneInput;
