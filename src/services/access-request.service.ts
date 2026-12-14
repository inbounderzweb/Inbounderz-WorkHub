/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type { CurrentUser } from "@/lib/auth/current-user";
import { badRequest, conflict, forbidden, notFound } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { getRoleByKey } from "@/lib/roles";
import { ASSIGNABLE_ROLES, hasPermission } from "@/lib/permissions";
import { roleName } from "@/lib/constants";
import { AccessRequest, Department, Role, User } from "@/models";
import type { AccessRequestDTO, AccessRequestList } from "@/types/access-request";
import type { ApproveAccessInput } from "@/lib/validations/access-request";
import { generateEmployeeId } from "./employee.service";
import { oid } from "./scope";

/** Where a Google sign-in ends up. Nothing here ever creates a session for a stranger. */
export type GoogleOutcome =
  | { kind: "allow"; userId: string }
  | { kind: "deny"; reason: "pending" | "rejected" | "domain" | "inactive" | "unverified" };

/** Comma-separated list in GOOGLE_ALLOWED_DOMAINS. Empty = any Google account may ask for access. */
function allowedDomains(): string[] {
  return (process.env.GOOGLE_ALLOWED_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
}

export async function handleGoogleSignIn(profile: { email?: string | null; name?: string | null; picture?: string | null; sub?: string | null; email_verified?: boolean }): Promise<GoogleOutcome> {
  const email = profile.email?.trim().toLowerCase();
  // An unverified address proves nothing about who is signing in.
  if (!email || profile.email_verified !== true) return { kind: "deny", reason: "unverified" };

  // Existing people are matched by email, as before.
  const user = await User.findOne({ email }).select("status avatarUrl").lean();
  if (user) {
    if (user.status !== "ACTIVE") return { kind: "deny", reason: "inactive" };
    return { kind: "allow", userId: String(user._id) };
  }

  const domains = allowedDomains();
  if (domains.length && !domains.includes(email.split("@")[1])) return { kind: "deny", reason: "domain" };

  const name = (profile.name ?? "").trim().slice(0, 120) || email.split("@")[0];
  const existing = await AccessRequest.findOne({ email }).select("status").lean();
  if (existing) {
    await AccessRequest.updateOne({ _id: existing._id }, { $inc: { attempts: 1 }, $set: { lastAttemptAt: new Date() } });
    return { kind: "deny", reason: existing.status === "REJECTED" ? "rejected" : "pending" };
  }

  const created = await AccessRequest.create({ email, name, picture: profile.picture ?? "", googleId: profile.sub ?? "" });
  // Tell everyone who can approve. Done here (not on the approver's screen) so it is not missed.
  const approvers = await approverIds();
  await notify({
    recipients: approvers,
    type: "ACCOUNT",
    title: "New sign-in waiting for approval",
    message: `${name} (${email}) signed in with Google and needs approval before they can see anything.`,
    link: "/access-requests",
    entityType: "AccessRequest",
    entityId: created._id,
    actionable: true,
  });
  return { kind: "deny", reason: "pending" };
}

async function approverIds() {
  const roles = await Role.find({ permissions: "access:approve" }).select("_id").lean();
  const users = await User.find({ role: { $in: roles.map((r) => r._id) }, status: "ACTIVE" }).select("_id").lean();
  return users.map((u) => u._id);
}

const toDTO = (r: any): AccessRequestDTO => ({
  id: String(r._id),
  email: r.email,
  name: r.name,
  picture: r.picture ?? "",
  status: r.status,
  attempts: r.attempts ?? 1,
  requestedAt: r.createdAt.toISOString(),
  lastAttemptAt: r.lastAttemptAt.toISOString(),
  decidedBy: r.decidedBy?.name ?? null,
  decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
  reason: r.reason ?? "",
});

function assertCan(actor: CurrentUser) {
  if (!hasPermission(actor, "access:approve")) throw forbidden();
}

export async function listAccessRequests(actor: CurrentUser, status: "PENDING" | "APPROVED" | "REJECTED"): Promise<AccessRequestList> {
  assertCan(actor);
  const [rows, grouped] = await Promise.all([
    AccessRequest.find({ status }).populate("decidedBy", "name").sort({ lastAttemptAt: -1 }).limit(200).lean(),
    AccessRequest.aggregate<{ _id: string; n: number }>([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
  ]);
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const g of grouped) counts[g._id as keyof typeof counts] = g.n;
  return {
    items: rows.map(toDTO),
    counts,
    roles: ASSIGNABLE_ROLES[actor.role].map((key) => ({ key, name: roleName(key) })),
  };
}

export async function pendingAccessCount(actor: CurrentUser): Promise<number> {
  if (!hasPermission(actor, "access:approve")) return 0;
  return AccessRequest.countDocuments({ status: "PENDING" });
}

export async function approveAccess(actor: CurrentUser, id: string, input: ApproveAccessInput): Promise<AccessRequestDTO> {
  assertCan(actor);
  // A Project Manager can only hand out the roles below their own, exactly like creating an employee.
  if (!ASSIGNABLE_ROLES[actor.role].includes(input.role)) throw forbidden(`You cannot give the ${roleName(input.role)} role`);
  const request = await AccessRequest.findById(id);
  if (!request) throw notFound("Request not found");
  if (request.status === "APPROVED") throw conflict("Already approved");
  if (await User.exists({ email: request.email })) throw conflict("This person already has an account");

  let department = null;
  if (input.department) {
    const dept = await Department.findById(input.department).select("status").lean();
    if (!dept || dept.status !== "ACTIVE") throw badRequest("Pick an active department", { department: "Pick an active department" });
    department = dept._id;
  }

  const role = await getRoleByKey(input.role);
  // Nobody knows this password: Google is their way in (they can still set one with "Forgot password").
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12);
  const created = await User.create({
    name: request.name || request.email.split("@")[0],
    email: request.email,
    employeeId: await generateEmployeeId(),
    passwordHash,
    role: oid(role.id),
    department,
    status: "ACTIVE",
    avatarUrl: request.picture ?? "",
    createdBy: oid(actor.id),
  });

  request.status = "APPROVED";
  request.user = created._id;
  request.decidedBy = oid(actor.id);
  request.decidedAt = new Date();
  request.reason = "";
  await request.save();

  await recordAudit({
    actorId: actor.id,
    action: "access.approve",
    entityType: "User",
    entityId: created._id,
    summary: `Approved Google sign-in for ${created.name} (${created.email}) as ${role.name}`,
  });
  await notify({
    recipients: await approverIds(),
    actorId: actor.id,
    type: "ACCOUNT",
    title: "Access approved",
    message: `${actor.name} approved ${created.name} as ${role.name}.`,
    link: `/employees/${created._id}`,
    entityType: "User",
    entityId: created._id,
  });
  const fresh = await AccessRequest.findById(request._id).populate("decidedBy", "name").lean();
  return toDTO(fresh);
}

export async function rejectAccess(actor: CurrentUser, id: string, reason: string): Promise<AccessRequestDTO> {
  assertCan(actor);
  const request = await AccessRequest.findById(id);
  if (!request) throw notFound("Request not found");
  if (request.status === "APPROVED") throw conflict("Already approved. Deactivate the employee instead.");
  request.status = "REJECTED";
  request.decidedBy = oid(actor.id);
  request.decidedAt = new Date();
  request.reason = reason;
  await request.save();
  await recordAudit({
    actorId: actor.id,
    action: "access.reject",
    entityType: "AccessRequest",
    entityId: request._id,
    summary: `Rejected Google sign-in for ${request.email}`,
  });
  const fresh = await AccessRequest.findById(request._id).populate("decidedBy", "name").lean();
  return toDTO(fresh);
}

/** Lets a rejected person ask again (an approver changed their mind). */
export async function reopenAccess(actor: CurrentUser, id: string): Promise<AccessRequestDTO> {
  assertCan(actor);
  const request = await AccessRequest.findById(id);
  if (!request) throw notFound("Request not found");
  if (request.status !== "REJECTED") throw conflict("Only a rejected request can be reopened");
  request.status = "PENDING";
  request.reason = "";
  await request.save();
  const fresh = await AccessRequest.findById(request._id).populate("decidedBy", "name").lean();
  return toDTO(fresh);
}
