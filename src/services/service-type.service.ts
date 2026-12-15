import "server-only";
import type { CurrentUser } from "@/lib/auth/current-user";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { CUSTOM_SERVICE_PREFIX, SERVICE_LABELS, SERVICE_SHORT_LABELS, SERVICE_TYPES, serviceLabel, type BuiltinServiceType } from "@/lib/constants";
import type { CustomFieldDef } from "@/lib/clients/custom-fields";
import { ClientServiceRequirement, Department, ServiceTypeOption } from "@/models";
import type { ServiceTypeDTO } from "@/types/service-type";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type { ServiceTypeDTO };

/**
 * The default services and how they are first set up. Departments are matched by name (the first department
 * whose name matches each pattern), so the defaults fit whatever departments exist; the Super Admin can change
 * all of it afterwards. Nothing here overwrites a change the Super Admin made: defaults are only inserted.
 */
const DEFAULTS: Record<BuiltinServiceType, { departments: RegExp[]; checklist: string[] }> = {
  SMM: {
    departments: [/digital marketing|marketing/i, /graphic|design/i, /content/i],
    checklist: ["Content calendar approved by the client", "Creatives designed", "Captions and hashtags written", "Posts scheduled", "Monthly performance report"],
  },
  SEM: {
    departments: [/digital marketing|marketing/i],
    checklist: ["Keyword research", "Campaign and ad groups set up", "Conversion tracking verified", "Ad copy approved", "Weekly bid and budget review", "Monthly performance report"],
  },
  SEO: {
    departments: [/digital marketing|marketing|seo/i, /content/i],
    checklist: ["Technical SEO audit", "Keyword research", "On-page optimisation", "Content plan", "Backlink outreach", "Monthly ranking report"],
  },
  WEBSITE: {
    departments: [/web|software/i, /graphic|design/i, /it\b|infrastructure/i],
    checklist: ["Sitemap and wireframes approved", "Design approved", "Pages developed", "Content added", "Testing on mobile and desktop", "Hosting, domain and SSL", "Launch"],
  },
  VIDEO: {
    departments: [/video/i],
    checklist: ["Script and storyboard approved", "Shoot planned", "Shoot done", "First cut", "Changes", "Final delivery"],
  },
  QUICK_WORK: { departments: [], checklist: ["Brief confirmed", "Work delivered", "Client approval"] },
};

const toFields = (rows: any[] | undefined): CustomFieldDef[] =>
  (rows ?? []).map((f) => ({ id: f.id, label: f.label, type: f.type, options: f.options ?? [], required: !!f.required, help: f.help ?? "" }));

const toDTO = (o: any, usage?: number): ServiceTypeDTO => ({
  id: String(o._id),
  type: o.key,
  name: o.name,
  isDefault: !!o.isDefault,
  isActive: o.isActive !== false,
  departments: (o.departments ?? []).filter((d: any) => d?._id).map((d: any) => ({ id: String(d._id), name: d.name, color: d.color ?? "#16a34a" })),
  checklist: o.checklist ?? [],
  fields: toFields(o.fields),
  ...(usage !== undefined ? { usage } : {}),
});

function requireAdmin(user: CurrentUser) {
  if (user.role !== "SUPER_ADMIN") throw forbidden("Only a Super Admin can manage service types");
}

let ready: Promise<void> | null = null;

/**
 * Makes sure the default services exist (and gives older added services their key). Runs once per server process;
 * every step is an idempotent upsert, so two processes starting together end up with the same rows.
 */
export function ensureServiceTypes(): Promise<void> {
  ready ??= (async () => {
    const depts: any[] = await Department.find({ status: "ACTIVE" }).select("name").sort({ createdAt: 1 }).lean();
    const match = (patterns: RegExp[]) => [...new Set(patterns.map((re) => depts.find((d) => re.test(d.name))?._id).filter(Boolean).map(String))].map(oid);
    await ServiceTypeOption.bulkWrite(SERVICE_TYPES.map((key, order) => ({
      updateOne: {
        filter: { key },
        update: { $setOnInsert: { key, name: SERVICE_LABELS[key], nameKey: SERVICE_LABELS[key].toLowerCase(), isDefault: true, isActive: true, departments: match(DEFAULTS[key].departments), checklist: DEFAULTS[key].checklist, order } },
        upsert: true,
      },
    })));
    const legacy: any[] = await ServiceTypeOption.find({ key: { $exists: false } }).lean();
    for (const l of legacy) await ServiceTypeOption.updateOne({ _id: l._id }, { $set: { key: `${CUSTOM_SERVICE_PREFIX}${l.name}`, isActive: true, isDefault: false } });
  })().catch((err) => { ready = null; throw err; });
  return ready;
}

const populated = () => ServiceTypeOption.find().populate("departments", "name color").sort({ isActive: -1, order: 1, createdAt: 1 });

/** Services offered for new requirements (active only). `all` adds deleted ones and usage counts, for the Settings screen. */
export async function listServiceTypes(opts: { all?: boolean } = {}): Promise<ServiceTypeDTO[]> {
  await ensureServiceTypes();
  const rows: any[] = await (opts.all ? populated() : populated().where({ isActive: true })).lean();
  if (!opts.all) return rows.map((r) => toDTO(r));
  const counts = await ClientServiceRequirement.aggregate([{ $match: { isActive: true } }, { $group: { _id: "$serviceType", n: { $sum: 1 } } }]);
  const by = new Map(counts.map((c) => [c._id, c.n]));
  return rows.map((r) => toDTO(r, by.get(r.key) ?? 0));
}

type Input = { name?: string; departments?: string[]; checklist?: string[]; fields?: CustomFieldDef[] };

async function validDepartments(ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length && (await Department.countDocuments({ _id: { $in: unique.map(oid) } })) !== unique.length) {
    throw unprocessable("A selected department no longer exists", { departments: "Unknown department" });
  }
  return unique.map(oid);
}
const cleanChecklist = (items: string[] = []) => [...new Map(items.map((i) => i.trim()).filter(Boolean).map((i) => [i.toLowerCase(), i])).values()];

export async function createServiceType(user: CurrentUser, input: Required<Pick<Input, "name">> & Input): Promise<ServiceTypeDTO> {
  requireAdmin(user);
  await ensureServiceTypes();
  const name = input.name.trim();
  const nameKey = name.toLowerCase();
  const builtin = SERVICE_TYPES.flatMap((t) => [t, SERVICE_LABELS[t], SERVICE_SHORT_LABELS[t], SERVICE_LABELS[t].replace(/ \(.*\)/, "")]);
  const existing: any = await ServiceTypeOption.findOne({ $or: [{ nameKey }, { key: `${CUSTOM_SERVICE_PREFIX}${name}` }] }).lean();
  if (existing && existing.isActive === false) throw conflict(`"${existing.name}" was deleted earlier. Restore it instead of adding it again.`, { name: "Deleted earlier: restore it" });
  if (existing || builtin.some((b) => b.toLowerCase() === nameKey)) throw conflict("A service type with this name already exists", { name: "Already exists" });
  const created = await ServiceTypeOption.create({
    key: `${CUSTOM_SERVICE_PREFIX}${name}`, name, nameKey, isDefault: false, isActive: true,
    departments: await validDepartments(input.departments ?? []), checklist: cleanChecklist(input.checklist), fields: input.fields ?? [], createdBy: user.id,
  });
  await recordAudit({ actorId: user.id, action: "service_type.create", entityType: "ServiceType", entityId: created._id, summary: `Added service type ${name}` });
  return toDTO(await ServiceTypeOption.findById(created._id).populate("departments", "name color").lean());
}

/** Departments, checklist and custom fields can always change. The name is fixed: requirements already carry it. */
export async function updateServiceType(user: CurrentUser, id: string, input: Input & { isActive?: boolean }): Promise<ServiceTypeDTO> {
  requireAdmin(user);
  const row: any = await ServiceTypeOption.findById(id).populate("departments", "name").lean();
  if (!row) throw notFound("Service type not found");
  const set: Record<string, unknown> = { updatedBy: oid(user.id) };
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (input.departments) {
    set.departments = await validDepartments(input.departments);
    const names: any[] = await Department.find({ _id: { $in: set.departments as any[] } }).select("name").lean();
    changes.departments = { from: (row.departments ?? []).map((d: any) => d.name), to: names.map((d) => d.name) };
  }
  if (input.checklist) { set.checklist = cleanChecklist(input.checklist); changes.checklist = { from: row.checklist, to: set.checklist }; }
  if (input.fields) {
    const label = (list: CustomFieldDef[]) => list.map((f) => `${f.label} (${f.type}${f.required ? ", required" : ""})`);
    set.fields = input.fields;
    changes.fields = { from: label(toFields(row.fields)), to: label(input.fields) };
  }
  if (input.isActive !== undefined && input.isActive !== (row.isActive !== false)) { set.isActive = input.isActive; changes.status = { from: row.isActive === false ? "deleted" : "active", to: input.isActive ? "active" : "deleted" }; }
  await ServiceTypeOption.updateOne({ _id: row._id }, { $set: set });
  await recordAudit({
    actorId: user.id, action: input.isActive === true ? "service_type.restore" : "service_type.update", entityType: "ServiceType", entityId: row._id,
    summary: `${input.isActive === true ? "Restored" : "Updated"} service type ${row.name}`, changes,
  });
  return toDTO(await ServiceTypeOption.findById(row._id).populate("departments", "name color").lean());
}

/** Stops it being offered for new requirements. Requirements and projects that already use it keep it. */
export async function deleteServiceType(user: CurrentUser, id: string): Promise<void> {
  requireAdmin(user);
  const row: any = await ServiceTypeOption.findById(id).lean();
  if (!row) throw notFound("Service type not found");
  if (row.isActive === false) return;
  await ServiceTypeOption.updateOne({ _id: row._id }, { $set: { isActive: false, updatedBy: oid(user.id) } });
  await recordAudit({ actorId: user.id, action: "service_type.delete", entityType: "ServiceType", entityId: row._id, summary: `Deleted service type ${row.name} (kept on existing requirements)` });
}

/**
 * A NEW requirement may only use a service that is offered (active). Read outside the caller's transaction on
 * purpose: service types aren't part of it, and a transaction's snapshot can't see defaults created after it began.
 */
export async function assertServiceTypesOffered(types: string[]) {
  await ensureServiceTypes();
  for (const type of new Set(types)) {
    const found = await ServiceTypeOption.exists({ key: type, isActive: true });
    if (!found) throw unprocessable(`The service "${serviceLabel(type)}" is no longer offered`, { requirements: "Service no longer offered" });
  }
}

/**
 * The custom fields of each ACTIVE service, for validating requirements. A deleted service isn't offered, so its
 * fields aren't enforced: requirements that use it keep their values as they are. Read outside any transaction.
 */
export async function customFieldsFor(types: string[]): Promise<Map<string, CustomFieldDef[]>> {
  await ensureServiceTypes();
  const rows: any[] = await ServiceTypeOption.find({ key: { $in: [...new Set(types)] }, isActive: true }).select("key fields").lean();
  return new Map(rows.map((r) => [r.key, toFields(r.fields)]));
}

/* ------------------------------------------------------------------ */
/* Who delivers a service                                              */
/* ------------------------------------------------------------------ */

export type ServiceDelivery = { type: string; name: string; checklist: string[]; departments: { id: string; name: string; head: string | null; teamLeaders: string[] }[] };

/** For each service key: its name, checklist and the departments that deliver it (with their heads and leads). */
export async function deliveryFor(types: string[]): Promise<Map<string, ServiceDelivery>> {
  await ensureServiceTypes();
  const rows: any[] = await ServiceTypeOption.find({ key: { $in: [...new Set(types)] } }).populate("departments", "name head teamLeaders status").lean();
  return new Map(rows.map((r) => [r.key, {
    type: r.key,
    name: r.name ?? serviceLabel(r.key),
    checklist: r.checklist ?? [],
    departments: (r.departments ?? []).filter((d: any) => d?._id && d.status !== "ARCHIVED").map((d: any) => ({ id: String(d._id), name: d.name, head: d.head ? String(d.head) : null, teamLeaders: (d.teamLeaders ?? []).map(String) })),
  }]));
}

const checklistText = (items: string[], max = 6) => (items.length ? ` Checklist: ${items.slice(0, max).join("; ")}${items.length > max ? `; +${items.length - max} more` : ""}.` : "");

/**
 * A client approved some services: tell ONLY the departments that deliver each one (head and team leaders),
 * with the service's checklist. For information: nobody starts until the Project Manager assigns the work.
 */
export async function announceApprovedServices(user: CurrentUser, client: { _id: unknown; name: string; clientCode?: string }, approved: { serviceType: string; summary?: string }[]) {
  if (!approved.length) return;
  const delivery = await deliveryFor(approved.map((a) => a.serviceType));
  for (const a of approved) {
    const d = delivery.get(a.serviceType);
    if (!d?.departments.length) continue;
    for (const dept of d.departments) {
      await notify({
        recipients: [dept.head, ...dept.teamLeaders], actorId: user.id, type: "CLIENT", actionable: false,
        entityType: "Client", entityId: client._id as any,
        title: `${client.name} approved ${d.name}`,
        message: `${dept.name} delivers this service.${a.summary ? ` ${a.summary}.` : ""}${checklistText(d.checklist)} For your information: work starts when the Project Manager assigns your department.`.slice(0, 1000),
      });
    }
  }
}

/** The services of a project each department delivers, as text for that department's notification. */
export function servicesForDepartment(delivery: Map<string, ServiceDelivery>, services: { serviceType: string; confirmedScope?: string }[], departmentId: string): string {
  const mine = services.map((s) => ({ s, d: delivery.get(s.serviceType) })).filter((x) => x.d?.departments.some((dep) => dep.id === departmentId));
  return mine.map(({ s, d }) => `${d!.name}${s.confirmedScope ? ` (${s.confirmedScope.slice(0, 120)})` : ""}.${checklistText(d!.checklist, 5)}`).join(" ");
}


/**
 * A project description often lists every service the client asked for, one "<Service>: <details>" line each
 * (the project form fills it in that way). This keeps only the lines for services these departments deliver
 * (Settings → Service types), so a department never reads another department's work. Everything else, such as
 * general text the Project Manager typed, and services with no delivering department, is left as it is.
 */
export async function scopeToDepartments(text: string, departmentIds: Iterable<string>): Promise<string> {
  if (!text) return "";
  await ensureServiceTypes();
  const mine = new Set(departmentIds);
  const types: any[] = await ServiceTypeOption.find().select("key departments").lean();
  return text
    .split("\n")
    .filter((line) => {
      const service = types.find((t) => line.startsWith(`${serviceLabel(t.key)}:`));
      return !service?.departments?.length || service.departments.some((d: unknown) => mine.has(String(d)));
    })
    .join("\n")
    .trim();
}
