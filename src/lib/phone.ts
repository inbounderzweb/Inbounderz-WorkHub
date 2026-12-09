/**
 * Phone numbers: a country code and a national number, kept apart in the form and stored together as
 * "+<code> <digits>" (e.g. "+91 9876543210"). Client-safe; the same rules run in the browser and on the server.
 *
 * The national number is checked for length per country (and, for India, that a mobile starts with 6–9), and
 * the whole number may not exceed the 15 digits the international standard (E.164) allows.
 */

export type Country = { iso: string; name: string; dial: string; flag: string; min: number; max: number; example: string; pattern?: RegExp; patternHint?: string };

/** Most-used first; the rest alphabetically. Add a country here and both the picker and validation know it. */
export const COUNTRIES: Country[] = [
  { iso: "IN", name: "India", dial: "91", flag: "🇮🇳", min: 10, max: 10, example: "98765 43210", pattern: /^[6-9]/, patternHint: "An Indian mobile number starts with 6, 7, 8 or 9" },
  { iso: "AE", name: "United Arab Emirates", dial: "971", flag: "🇦🇪", min: 8, max: 9, example: "50 123 4567" },
  { iso: "US", name: "United States / Canada", dial: "1", flag: "🇺🇸", min: 10, max: 10, example: "201 555 0123" },
  { iso: "GB", name: "United Kingdom", dial: "44", flag: "🇬🇧", min: 9, max: 10, example: "7400 123456" },
  { iso: "SA", name: "Saudi Arabia", dial: "966", flag: "🇸🇦", min: 9, max: 9, example: "51 234 5678" },
  { iso: "QA", name: "Qatar", dial: "974", flag: "🇶🇦", min: 8, max: 8, example: "3312 3456" },
  { iso: "KW", name: "Kuwait", dial: "965", flag: "🇰🇼", min: 8, max: 8, example: "5001 2345" },
  { iso: "OM", name: "Oman", dial: "968", flag: "🇴🇲", min: 8, max: 8, example: "9212 3456" },
  { iso: "BH", name: "Bahrain", dial: "973", flag: "🇧🇭", min: 8, max: 8, example: "3600 1234" },
  { iso: "SG", name: "Singapore", dial: "65", flag: "🇸🇬", min: 8, max: 8, example: "8123 4567" },
  { iso: "AU", name: "Australia", dial: "61", flag: "🇦🇺", min: 9, max: 9, example: "412 345 678" },
  { iso: "BD", name: "Bangladesh", dial: "880", flag: "🇧🇩", min: 10, max: 10, example: "1812 345678" },
  { iso: "DE", name: "Germany", dial: "49", flag: "🇩🇪", min: 10, max: 11, example: "1512 3456789" },
  { iso: "FR", name: "France", dial: "33", flag: "🇫🇷", min: 9, max: 9, example: "6 12 34 56 78" },
  { iso: "IE", name: "Ireland", dial: "353", flag: "🇮🇪", min: 9, max: 9, example: "85 012 3456" },
  { iso: "MY", name: "Malaysia", dial: "60", flag: "🇲🇾", min: 9, max: 10, example: "12 345 6789" },
  { iso: "MV", name: "Maldives", dial: "960", flag: "🇲🇻", min: 7, max: 7, example: "771 2345" },
  { iso: "NP", name: "Nepal", dial: "977", flag: "🇳🇵", min: 10, max: 10, example: "984 1234567" },
  { iso: "NL", name: "Netherlands", dial: "31", flag: "🇳🇱", min: 9, max: 9, example: "6 12345678" },
  { iso: "NZ", name: "New Zealand", dial: "64", flag: "🇳🇿", min: 8, max: 10, example: "21 123 4567" },
  { iso: "LK", name: "Sri Lanka", dial: "94", flag: "🇱🇰", min: 9, max: 9, example: "71 234 5678" },
  { iso: "ZA", name: "South Africa", dial: "27", flag: "🇿🇦", min: 9, max: 9, example: "71 123 4567" },
];

export const DEFAULT_DIAL = "91";
const byDial = new Map(COUNTRIES.map((c) => [c.dial, c]));
export const countryFor = (dial: string) => byDial.get(dial);

export type PhoneParts = { dial: string; number: string };

/** "+91 9876543210" → { dial: "91", number: "9876543210" }. Also reads older free-typed numbers. */
export function splitPhone(value: string | null | undefined): PhoneParts {
  const raw = (value ?? "").trim();
  if (!raw) return { dial: DEFAULT_DIAL, number: "" };
  const plus = raw.startsWith("+") || raw.startsWith("00");
  const spaced = raw.match(/^\+(\d{1,4})[\s-]+(.*)$/);
  if (spaced && byDial.has(spaced[1])) return { dial: spaced[1], number: spaced[2].replace(/\D/g, "") };
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("00")) digits = digits.slice(2);
  if (plus) {
    // Longest known code first: "+9715..." is the UAE (971), not India (91).
    for (const len of [4, 3, 2, 1]) {
      const code = digits.slice(0, len);
      if (byDial.has(code)) return { dial: code, number: digits.slice(len) };
    }
    return { dial: "", number: digits };
  }
  // No code typed: an Indian number, written with or without the trunk 0.
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return { dial: DEFAULT_DIAL, number: digits };
}

export const joinPhone = (p: PhoneParts) => (p.number ? `+${p.dial} ${p.number}` : "");

/** Why a phone number is wrong, or null when it is fine. An empty value is fine unless `required`. */
export function phoneError(value: string | null | undefined, opts: { required?: boolean } = {}): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return opts.required ? "Enter the phone number" : null;
  if (/[a-z]/i.test(raw)) return "Use digits only";
  const { dial, number } = splitPhone(raw);
  if (!dial) return "Choose the country code";
  if (!number) return "Enter the phone number";
  const c = countryFor(dial);
  if (!c) return "Choose a country code from the list";
  if (number.length < c.min || number.length > c.max) {
    return c.min === c.max ? `Numbers in ${c.name} have ${c.min} digits` : `Numbers in ${c.name} have ${c.min}–${c.max} digits`;
  }
  if (c.pattern && !c.pattern.test(number)) return c.patternHint ?? "Check the number";
  if (/^(\d)\1+$/.test(number)) return "Enter a real phone number";
  if (dial.length + number.length > 15) return "That number is too long";
  return null;
}

/** The stored form of a valid number ("+91 9876543210"), or "" when empty. Call only after phoneError() is null. */
export const canonicalPhone = (value: string | null | undefined) => joinPhone(splitPhone(value));
