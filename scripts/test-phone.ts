/** Phone numbers: country code + number, the same rules in the browser and on the server. No database needed. */
import assert from "node:assert/strict";
import { canonicalPhone, phoneError, splitPhone } from "@/lib/phone";
import { phoneSchema, requiredPhoneSchema } from "@/lib/validations/common";
import { createClientSchema } from "@/lib/validations/client";
import { normalizePhone } from "@/lib/clients/normalize";

let count = 0;
const check = (name: string, work: () => void) => { work(); count++; console.log(`PASS ${name}`); };

check("country code and number are read from the stored form and from older free-typed numbers", () => {
  assert.deepEqual(splitPhone("+91 9876543210"), { dial: "91", number: "9876543210" });
  assert.deepEqual(splitPhone("+91 98765-43210"), { dial: "91", number: "9876543210" });
  assert.deepEqual(splitPhone("+919876543210"), { dial: "91", number: "9876543210" });
  assert.deepEqual(splitPhone("+971501234567"), { dial: "971", number: "501234567" }, "longest code wins: UAE, not India");
  assert.deepEqual(splitPhone("0091 98765 43210"), { dial: "91", number: "9876543210" });
  assert.deepEqual(splitPhone("098765 43210"), { dial: "91", number: "9876543210" }, "trunk 0 dropped");
  assert.deepEqual(splitPhone("98765 43210"), { dial: "91", number: "9876543210" }, "no code typed: India");
  assert.equal(splitPhone("+999 123456").dial, "", "unknown code is not guessed");
});

check("both parts are required, and lengths are checked per country", () => {
  assert.equal(phoneError(""), null);
  assert.equal(phoneError("", { required: true }), "Enter the phone number");
  assert.equal(phoneError("+999 1234567"), "Choose the country code");
  assert.match(phoneError("+91 98765")!, /Numbers in India have 10 digits/);
  assert.match(phoneError("+91 1234567890")!, /starts with 6, 7, 8 or 9/);
  assert.equal(phoneError("+91 9876543210"), null);
  assert.equal(phoneError("+971 501234567"), null);
  assert.match(phoneError("+971 5012345678")!, /8–9 digits/);
  assert.equal(phoneError("+1 2015550123"), null);
  assert.equal(phoneError("+91 9999999999"), "Enter a real phone number");
  assert.equal(phoneError("+91 98765abcde"), "Use digits only");
});

check("schemas store one format, keep empty optional, and reject bad numbers with the reason", () => {
  assert.equal(phoneSchema.parse("+91 98765 43210"), "+91 9876543210");
  assert.equal(phoneSchema.parse("098765 43210"), "+91 9876543210", "older numbers are stored canonically");
  assert.equal(phoneSchema.parse(""), "");
  assert.throws(() => requiredPhoneSchema.parse(""), /Enter the phone number/);
  const bad = phoneSchema.safeParse("+91 12345");
  assert.equal(bad.success, false);
  assert.match(bad.error!.issues[0].message, /10 digits/);
  assert.equal(canonicalPhone("+44 7400 123456"), "+44 7400123456");
});

check("client form: email or phone still required; a phone-only client is fine", () => {
  const base = { name: "Acme", contactPerson: "Anita", projectManager: "", requirements: [] };
  assert.equal(createClientSchema.safeParse({ ...base, email: "", phone: "" }).success, false);
  const ok = createClientSchema.safeParse({ ...base, email: "", phone: "+91 98765 43210" });
  assert.ok(ok.success, JSON.stringify(ok.error?.issues));
  assert.equal(ok.data!.phone, "+91 9876543210");
  const badAlt = createClientSchema.safeParse({ ...base, email: "a@acme.test", alternateContact: { name: "B", email: "", phone: "+91 123" } });
  assert.equal(badAlt.success, false);
});

check("duplicate detection still matches the same number written differently", () => {
  assert.equal(normalizePhone("+91 9876543210"), normalizePhone("098765 43210"));
});

console.log(`\n${count} phone checks passed.`);
