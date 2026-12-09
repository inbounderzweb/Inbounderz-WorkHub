"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { COUNTRIES, DEFAULT_DIAL, countryFor, joinPhone, splitPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";

/**
 * Phone number in two boxes: the country code and the number. The value is one string, "+91 9876543210"
 * (empty when no number is typed), so it drops into any form field. Validation lives in lib/phone.ts and runs
 * the same in the browser and on the server.
 */
export function PhoneInput({ id, value, onChange, onBlur, disabled, invalid, label = "Phone", className }: {
  id?: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  invalid?: boolean;
  /** Used for the two boxes' accessible names: "<label> country code" and "<label> number". */
  label?: string;
  className?: string;
}) {
  const parsed = splitPhone(value);
  // The code is remembered even before a number is typed (an empty value carries no code).
  const [pickedDial, setPickedDial] = useState(parsed.dial || DEFAULT_DIAL);
  const dial = value ? parsed.dial : pickedDial;
  const number = value ? parsed.number : "";
  const country = countryFor(dial);

  const changeDial = (next: string) => {
    setPickedDial(next);
    if (number) onChange(joinPhone({ dial: next, number }));
  };
  const changeNumber = (text: string) => {
    // Pasting a full international number ("+971 50 123 4567") fills both boxes.
    if (/^\s*(\+|00)/.test(text)) {
      const p = splitPhone(text);
      if (p.dial) { setPickedDial(p.dial); onChange(joinPhone(p)); return; }
    }
    const digits = text.replace(/\D/g, "").slice(0, 15);
    onChange(joinPhone({ dial: dial || pickedDial, number: digits }));
  };

  return (
    <div className={cn("flex gap-2", className)}>
      <Select value={dial || undefined} onValueChange={changeDial} disabled={disabled}>
        <SelectTrigger aria-label={`${label} country code`} aria-invalid={invalid && !dial ? true : undefined} className="w-28 shrink-0">
          <SelectValue placeholder="Code">{country ? <><span aria-hidden>{country.flag}</span> +{country.dial}</> : null}</SelectValue>
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {COUNTRIES.map((c) => (
            <SelectItem key={c.iso} value={c.dial} textValue={`${c.name} +${c.dial}`}>
              <span aria-hidden>{c.flag}</span> +{c.dial} <span className="text-xs text-muted-foreground">{c.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        id={id}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        aria-label={`${label} number`}
        aria-invalid={invalid || undefined}
        placeholder={country?.example ?? "Phone number"}
        value={number}
        disabled={disabled}
        onBlur={onBlur}
        onChange={(e) => changeNumber(e.target.value)}
        className="min-w-0 flex-1"
      />
    </div>
  );
}

/** Shown in place of a raw stored number: "🇮🇳 +91 98765 43210". */
export function formatPhone(value: string | null | undefined): string {
  if (!value) return "";
  const { dial, number } = splitPhone(value);
  const c = countryFor(dial);
  if (!c || !number) return value;
  const grouped = number.length === 10 ? `${number.slice(0, 5)} ${number.slice(5)}` : number.replace(/(\d{3,4})(?=\d{3,})/g, "$1 ");
  return `${c.flag} +${dial} ${grouped}`;
}
