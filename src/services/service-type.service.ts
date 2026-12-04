import "server-only";
import type { ClientSession } from "mongoose";
import type { CurrentUser } from "@/lib/auth/current-user";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { CUSTOM_SERVICE_PREFIX, SERVICE_LABELS, SERVICE_SHORT_LABELS, SERVICE_TYPES, isCustomService, serviceLabel } from "@/lib/constants";
import { ServiceTypeOption } from "@/models";

export type ServiceTypeDTO = { id: string; type: `CUSTOM:${string}`; name: string };

const toDTO = (o: { _id: unknown; name: string }): ServiceTypeDTO => ({ id: String(o._id), type: `${CUSTOM_SERVICE_PREFIX}${o.name}` as ServiceTypeDTO["type"], name: o.name });

function requireAdmin(user: CurrentUser) {
  if (user.role !== "SUPER_ADMIN") throw forbidden("Only a Super Admin can manage service types");
}

/** The added service types. The built-in ones are always available and are not listed here. */
export async function listServiceTypes(): Promise<ServiceTypeDTO[]> {
  const rows = await ServiceTypeOption.find().sort({ createdAt: 1 }).lean();
  return rows.map(toDTO);
}

export async function createServiceType(user: CurrentUser, name: string): Promise<ServiceTypeDTO> {
  requireAdmin(user);
  const nameKey = name.toLowerCase();
  const builtin = SERVICE_TYPES.flatMap((t) => [t, SERVICE_LABELS[t], SERVICE_SHORT_LABELS[t], SERVICE_LABELS[t].replace(/ \(.*\)/, "")]);
  if (builtin.some((b) => b.toLowerCase() === nameKey) || (await ServiceTypeOption.exists({ nameKey }))) {
    throw conflict("A service type with this name already exists", { name: "Already exists" });
  }
  const created = await ServiceTypeOption.create({ name, nameKey, createdBy: user.id });
  await recordAudit({ actorId: user.id, action: "service_type.create", entityType: "ServiceType", entityId: created._id, summary: `Added service type ${name}` });
  return toDTO(created);
}

/** Stops the type being offered. Requirements and projects that already use it are left as they are. */
export async function deleteServiceType(user: CurrentUser, id: string): Promise<void> {
  requireAdmin(user);
  const removed = await ServiceTypeOption.findByIdAndDelete(id);
  if (!removed) throw notFound("Service type not found");
  await recordAudit({ actorId: user.id, action: "service_type.delete", entityType: "ServiceType", entityId: removed._id, summary: `Deleted service type ${removed.name}` });
}

/** A new requirement may only use an added type that still exists. */
export async function assertServiceTypesOffered(types: string[], session?: ClientSession) {
  for (const type of new Set(types.filter(isCustomService))) {
    const found = await ServiceTypeOption.exists({ name: serviceLabel(type) }).session(session ?? null);
    if (!found) throw unprocessable(`The service type "${serviceLabel(type)}" no longer exists`, { requirements: "Service type no longer exists" });
  }
}
