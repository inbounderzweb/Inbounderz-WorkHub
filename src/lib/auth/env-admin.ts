import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { syncRoles } from "@/lib/roles";
import { passwordSchema } from "@/lib/validations/common";
import { Role, User } from "@/models";

/**
 * The Super Admin named by SUPER_ADMIN_* signs in with the environment password;
 * the database password is never consulted for that email. A user record is still
 * kept because sessions, ownership and audit entries refer to its id.
 */
export function isEnvAdmin(email: string): boolean {
  return !!process.env.SUPER_ADMIN_PASSWORD && email === process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
}

export function matchesEnvPassword(password: string): boolean {
  const expected = process.env.SUPER_ADMIN_PASSWORD ?? "";
  if (!passwordSchema.safeParse(expected).success) {
    console.warn("SUPER_ADMIN_PASSWORD does not meet the password rules; Super Admin sign-in is disabled.");
    return false;
  }
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(password), digest(expected));
}

/** Creates the record if missing, and keeps it an active Super Admin. Call only after the password matched. */
export async function ensureEnvAdmin(email: string): Promise<void> {
  await syncRoles();
  // Queried directly: the cached role ids are stale if the collections were just dropped.
  const role = await Role.findOne({ key: "SUPER_ADMIN" }).select("_id").lean();
  if (!role) throw new Error("Role SUPER_ADMIN is not configured");

  const { matchedCount } = await User.updateOne({ email }, { $set: { role: role._id, status: "ACTIVE" } });
  if (matchedCount) return;

  const preferredId = (process.env.SUPER_ADMIN_EMPLOYEE_ID?.trim() || "IBZ-0001").toUpperCase();
  const taken = await User.exists({ employeeId: preferredId });
  await User.create({
    name: process.env.SUPER_ADMIN_NAME?.trim() || "Super Admin",
    email,
    employeeId: taken ? `SA-${randomBytes(4).toString("hex").toUpperCase()}` : preferredId,
    designation: "System Administrator",
    // Required by the schema. Random, so the database holds no usable password.
    passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
    role: role._id,
    status: "ACTIVE",
    joiningDate: new Date(),
  });
}
