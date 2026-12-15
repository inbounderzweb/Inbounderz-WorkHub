/**
 * Custom requirement fields a Super Admin defines per service (Settings → Service types). Pure (no I/O): the
 * settings API validates definitions with it, and the requirement form and the server validate values with it.
 *
 * Values are stored in the requirement's `config` under `cf_<id>`, next to the built-in fields. The id never
 * changes, so renaming a field keeps its values. Values of a field that was later deleted are kept as they are
 * (hidden), so deleting a field never destroys what Sales recorded.
 */
import { z } from "zod";

export const CUSTOM_FIELD_TYPES = ["text", "textarea", "number", "checkbox", "checkboxes", "dropdown", "radio", "date"] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];
export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "Short text",
  textarea: "Paragraph",
  number: "Number",
  checkbox: "Checkbox (yes / no)",
  checkboxes: "Checkboxes (pick several)",
  dropdown: "Dropdown (pick one)",
  radio: "Radio buttons (pick one)",
  date: "Date",
};
/** Types whose answers come from a list of options. */
export const OPTION_FIELD_TYPES: readonly CustomFieldType[] = ["checkboxes", "dropdown", "radio"];
export const hasOptions = (t: CustomFieldType) => OPTION_FIELD_TYPES.includes(t);

export const MAX_CUSTOM_FIELDS = 40;
/** Fields that can be added on one client's requirement. */
export const MAX_EXTRA_FIELDS = 20;
export const MAX_FIELD_OPTIONS = 50;
const MAX_TEXT = 200;
const MAX_PARAGRAPH = 2000;

export type CustomFieldDef = {
  /** Stable id: values are stored under `cf_<id>`. */
  id: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  /** Must be filled once the requirement is marked "Requirement collected" or later. */
  required: boolean;
  help: string;
};

export const CUSTOM_FIELD_PREFIX = "cf_";
export const customFieldKey = (id: string) => `${CUSTOM_FIELD_PREFIX}${id}`;
export const newFieldId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");

const fieldDefSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]{6,16}$/, "Invalid field id"),
    label: z.string().trim().min(1, "Enter a label").max(80, "Use at most 80 characters"),
    type: z.enum(CUSTOM_FIELD_TYPES, "Choose a field type"),
    options: z.array(z.string().trim().min(1, "Options can't be empty").max(80, "Keep each option under 80 characters")).max(MAX_FIELD_OPTIONS, `Up to ${MAX_FIELD_OPTIONS} options`).default([]),
    required: z.boolean().default(false),
    help: z.string().trim().max(200, "Keep the help text under 200 characters").default(""),
  })
  .transform((f) => ({ ...f, options: hasOptions(f.type) ? f.options : [] }))
  .superRefine((f, ctx) => {
    if (!hasOptions(f.type)) return;
    if (!f.options.length) ctx.addIssue({ code: "custom", path: ["options"], message: "Add at least one option" });
    const seen = new Set<string>();
    for (const o of f.options) {
      if (seen.has(o.toLowerCase())) { ctx.addIssue({ code: "custom", path: ["options"], message: `"${o}" is listed twice` }); break; }
      seen.add(o.toLowerCase());
    }
  });

/** A service's whole field list, as the settings API accepts it. */
export const customFieldsSchema = z
  .array(fieldDefSchema)
  .max(MAX_CUSTOM_FIELDS, `Up to ${MAX_CUSTOM_FIELDS} fields per service`)
  .superRefine((list, ctx) => {
    const ids = new Set<string>();
    const labels = new Set<string>();
    list.forEach((f, i) => {
      if (ids.has(f.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: "Duplicate field" });
      if (labels.has(f.label.toLowerCase())) ctx.addIssue({ code: "custom", path: [i, "label"], message: "Another field has this label" });
      ids.add(f.id);
      labels.add(f.label.toLowerCase());
    });
  });

/** Fields added on one client's requirement: same rules, fewer of them. */
export const extraFieldsSchema = customFieldsSchema.pipe(z.array(z.any()).max(MAX_EXTRA_FIELDS, `Up to ${MAX_EXTRA_FIELDS} extra fields per service`));

/* ------------------------------ Values ------------------------------ */

const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

/** The starting value of each field, for a new requirement. */
export function defaultCustomValues(defs: readonly CustomFieldDef[]): Record<string, unknown> {
  return Object.fromEntries(defs.map((d) => [customFieldKey(d.id), d.type === "checkbox" ? false : d.type === "checkboxes" ? [] : d.type === "text" || d.type === "textarea" ? "" : null]));
}

/** Keeps a value of a field that no longer exists, if it is a plain value; anything else is dropped. */
function keepOrphan(v: unknown): unknown {
  if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
  if (typeof v === "string") return v.slice(0, MAX_PARAGRAPH);
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.slice(0, MAX_FIELD_OPTIONS).map((x) => x.slice(0, 80));
  return undefined;
}

/**
 * Normalises the custom part of a config. `previous` is what is stored: an option that was later removed from a
 * dropdown stays valid for a requirement that already had it, so old records can still be edited and saved.
 * Returns the values (keyed `cf_<id>`) and errors (keyed `config.cf_<id>`). Required fields are checked by the caller.
 */
export function parseCustomValues(defs: readonly CustomFieldDef[], raw: Record<string, unknown>, previous: Record<string, unknown> = {}): { values: Record<string, unknown>; errors: Record<string, string> } {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const known = new Set(defs.map((d) => customFieldKey(d.id)));
  for (const [k, v] of Object.entries(raw)) {
    if (!k.startsWith(CUSTOM_FIELD_PREFIX) || known.has(k)) continue;
    const kept = keepOrphan(v);
    if (kept !== undefined) values[k] = kept;
  }
  for (const d of defs) {
    const key = customFieldKey(d.id);
    const v = raw[key];
    const err = (m: string) => { errors[`config.${key}`] = m; };
    const allowed = (x: string) => d.options.includes(x) || x === previous[key] || (Array.isArray(previous[key]) && (previous[key] as unknown[]).includes(x));
    switch (d.type) {
      case "text":
      case "textarea": {
        const s = isEmpty(v) ? "" : String(v).trim();
        const max = d.type === "text" ? MAX_TEXT : MAX_PARAGRAPH;
        if (s.length > max) err(`Use at most ${max} characters`);
        values[key] = s.slice(0, max);
        break;
      }
      case "number": {
        if (isEmpty(v)) { values[key] = null; break; }
        const n = Number(v);
        if (!Number.isFinite(n)) err("Enter a number");
        else if (Math.abs(n) > 1e12) err("Too large");
        values[key] = Number.isFinite(n) ? n : null;
        break;
      }
      case "checkbox":
        values[key] = v === true || v === "true";
        break;
      case "date": {
        if (isEmpty(v)) { values[key] = null; break; }
        if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) err("Invalid date");
        values[key] = typeof v === "string" ? v : null;
        break;
      }
      case "dropdown":
      case "radio": {
        if (isEmpty(v)) { values[key] = null; break; }
        if (typeof v !== "string" || !allowed(v)) err("Choose one of the listed options");
        values[key] = typeof v === "string" ? v : null;
        break;
      }
      case "checkboxes": {
        const list = isEmpty(v) ? [] : Array.isArray(v) ? v.map(String) : null;
        if (!list) { err("Choose from the listed options"); values[key] = []; break; }
        if (!list.every(allowed)) err("Choose from the listed options");
        values[key] = [...new Set(list)];
        break;
      }
    }
  }
  return { values, errors };
}

/** Required fields left empty. A required checkbox must be ticked. */
export function missingRequired(defs: readonly CustomFieldDef[], values: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const d of defs) {
    if (!d.required) continue;
    const v = values[customFieldKey(d.id)];
    if (d.type === "checkbox" ? v !== true : isEmpty(v)) errors[`config.${customFieldKey(d.id)}`] = d.type === "checkbox" ? "This must be ticked" : `Fill in ${d.label}`;
  }
  return errors;
}

/** A filled-in value as text, or null when empty. */
export function displayCustomValue(d: CustomFieldDef, v: unknown): string | null {
  if (d.type === "checkbox") return v === true ? "Yes" : null;
  if (isEmpty(v)) return null;
  return Array.isArray(v) ? v.join(", ") : String(v);
}
