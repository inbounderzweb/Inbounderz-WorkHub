"use client";

import { useState } from "react";
import { format, parseISO, isValid, startOfDay } from "date-fns";
import { CalendarDays, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * A date field with a calendar pop-up. Works the same in every browser (Safari's own date box has no calendar
 * button). Value in and out is "yyyy-MM-dd", or "" when empty, like a native <input type="date">.
 */
export function DatePicker({
  id,
  value,
  onChange,
  placeholder = "Pick a date",
  disablePast,
  invalid,
  className,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Days before today can't be chosen. */
  disablePast?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const parsed = value ? parseISO(value) : undefined;
  const selected = parsed && isValid(parsed) ? parsed : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("relative", className)}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            aria-invalid={invalid}
            className={cn("w-full justify-start pr-9 font-normal", !selected && "text-muted-foreground")}
          >
            <CalendarDays className="text-muted-foreground" />
            {selected ? format(selected, "EEE, d MMM yyyy") : placeholder}
          </Button>
        </PopoverTrigger>
        {selected ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear date"
            className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          captionLayout="dropdown"
          disabled={disablePast ? { before: startOfDay(new Date()) } : undefined}
          onSelect={(d) => {
            onChange(d ? format(d, "yyyy-MM-dd") : "");
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
