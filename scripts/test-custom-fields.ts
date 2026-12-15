/** Pure unit checks for custom requirement fields (Settings → Service types). No app, database or network needed. */
import assert from "node:assert/strict";
import { customFieldsSchema, type CustomFieldDef } from "../src/lib/clients/custom-fields";
import { configRows, defaultConfig, fieldsFor, parseRequirement } from "../src/lib/clients/service-requirements";

let n = 0;
const t = (label: string, fn: () => void) => { fn(); n++; console.log(`PASS ${label}`); };

const FIELDS: CustomFieldDef[] = [
  { id: "reels001", label: "Number of reels", type: "number", options: [], required: true, help: "" },
  { id: "tone0001", label: "Brand tone", type: "dropdown", options: ["Formal", "Playful"], required: false, help: "" },
  { id: "chan0001", label: "Channels", type: "checkboxes", options: ["Email", "SMS"], required: false, help: "" },
  { id: "nda00001", label: "NDA signed", type: "checkbox", options: [], required: true, help: "" },
  { id: "kick0001", label: "Kick-off", type: "date", options: [], required: false, help: "" },
  { id: "pace0001", label: "Pace", type: "radio", options: ["Fast", "Normal"], required: false, help: "" },
];
const parse = (raw: object, opts: Parameters<typeof parseRequirement>[1] = {}) => parseRequirement(raw, { fields: FIELDS, ...opts });

t("field definitions: option types need options, labels must be unique, other types drop options", () => {
  assert.ok(!customFieldsSchema.safeParse([{ id: "abcdef12", label: "Tone", type: "dropdown", options: [] }]).success);
  assert.ok(!customFieldsSchema.safeParse([{ id: "abcdef12", label: "A", type: "text" }, { id: "abcdef13", label: "a", type: "text" }]).success);
  assert.ok(!customFieldsSchema.safeParse([{ id: "abcdef12", label: "Tone", type: "radio", options: ["X", "x"] }]).success);
  const r = customFieldsSchema.parse([{ id: "abcdef12", label: " Notes ", type: "text", options: ["junk"] }]);
  assert.deepEqual(r[0], { id: "abcdef12", label: "Notes", type: "text", options: [], required: false, help: "" });
});
t("custom fields appear after the standard fields, with Additional requirements last", () => {
  const keys = fieldsFor("SMM", FIELDS).map((f) => f.key);
  assert.equal(keys.at(-1), "additional");
  assert.equal(keys.indexOf("cf_reels001"), keys.indexOf("billingCycle") + 1);
  assert.deepEqual(fieldsFor("SMM").map((f) => f.key), fieldsFor("SMM", []).map((f) => f.key));
  assert.equal(defaultConfig("CUSTOM:Email", FIELDS).cf_chan0001 instanceof Array, true);
});
t("an interested requirement doesn't need required custom fields; a collected one does", () => {
  assert.ok(parse({ serviceType: "CUSTOM:Email" }).ok);
  const r = parse({ serviceType: "CUSTOM:Email", status: "REQUIREMENT_COLLECTED", config: { description: "x" } });
  assert.ok(!r.ok && r.errors["config.cf_reels001"] && r.errors["config.cf_nda00001"] && r.errors._);
});
t("an added service with custom fields doesn't also need the description", () => {
  const r = parse({ serviceType: "CUSTOM:Email", status: "REQUIREMENT_COLLECTED", config: { cf_reels001: "3", cf_nda00001: true } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.value.config.cf_reels001, 3);
  const none = parseRequirement({ serviceType: "CUSTOM:Email", status: "REQUIREMENT_COLLECTED", config: {} });
  assert.ok(!none.ok && none.errors["config.description"]);
});
t("values are validated by type and options", () => {
  const r = parse({ serviceType: "SMM", config: { cf_tone0001: "Rude", cf_chan0001: ["Email", "Fax"], cf_kick0001: "tomorrow", cf_reels001: "lots", cf_pace0001: "Slow" } });
  assert.ok(!r.ok);
  for (const k of ["tone0001", "chan0001", "kick0001", "reels001", "pace0001"]) assert.ok(r.errors[`config.cf_${k}`], k);
});
t("custom values are stored with the built-in config, summarised and shown", () => {
  const r = parse({ serviceType: "SMM", config: { posters: 3, cf_reels001: 8, cf_tone0001: "Playful", cf_chan0001: ["SMS", "SMS"], cf_nda00001: true, cf_pace0001: "Fast", cf_kick0001: "2026-12-20" } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.value.config.cf_chan0001, ["SMS"]);
  assert.equal(r.value.config.posters, 3);
  assert.match(r.value.summary, /3 posters.*Number of reels: 8 · Brand tone: Playful · Channels: SMS · NDA signed/);
  const rows = configRows("SMM", r.value.config, FIELDS);
  assert.deepEqual(rows.find((x) => x.label === "Pace"), { label: "Pace", value: "Fast" });
  assert.deepEqual(rows.find((x) => x.label === "NDA signed"), { label: "NDA signed", value: "Yes" });
});
t("an option removed later stays valid on a requirement that already had it", () => {
  const raw = { serviceType: "SMM", config: { cf_tone0001: "Casual" } };
  assert.ok(!parse(raw).ok);
  assert.ok(parse(raw, { existingConfig: { cf_tone0001: "Casual" } }).ok);
});
t("values of a deleted field are kept (plain values only), never validated", () => {
  const r = parseRequirement({ serviceType: "SMM", config: { cf_gone0001: "old answer", cf_gone0002: { evil: 1 }, notAField: 1 } });
  assert.ok(r.ok);
  assert.equal(r.value.config.cf_gone0001, "old answer");
  assert.ok(!("cf_gone0002" in r.value.config) && !("notAField" in r.value.config));
});

t("fields added for one client are validated, required and stored with the requirement", () => {
  const extra = [{ id: "extra001", label: "Competitor sites", type: "text", required: true }];
  const r1 = parse({ serviceType: "SMM", status: "REQUIREMENT_COLLECTED", extraFields: extra, config: { posters: 1, platforms: ["Instagram"], billingCycle: "MONTHLY", cf_reels001: 2, cf_nda00001: true } });
  assert.ok(!r1.ok && r1.errors["config.cf_extra001"]);
  const r2 = parse({ serviceType: "SMM", extraFields: extra, config: { cf_extra001: "acme.com" } });
  assert.ok(r2.ok, JSON.stringify(r2));
  assert.deepEqual(r2.value.extraFields, [{ id: "extra001", label: "Competitor sites", type: "text", options: [], required: true, help: "" }]);
  assert.match(r2.value.summary, /Competitor sites: acme.com/);
});
t("a bad or clashing extra field is refused", () => {
  const bad = parse({ serviceType: "SMM", extraFields: [{ id: "extra001", label: "Tone", type: "dropdown", options: [] }] });
  assert.ok(!bad.ok && bad.errors.extraFields);
  const clash = parse({ serviceType: "SMM", extraFields: [{ id: "reels001", label: "Other", type: "text" }] });
  assert.ok(!clash.ok && clash.errors.extraFields);
  const many = parse({ serviceType: "SMM", extraFields: Array.from({ length: 21 }, (_, i) => ({ id: `many${String(i).padStart(4, "0")}`, label: `F${i}`, type: "text" })) });
  assert.ok(!many.ok && many.errors.extraFields);
});

console.log(`\n${n} checks passed`);
