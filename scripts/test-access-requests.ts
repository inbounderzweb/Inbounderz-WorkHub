/** Google sign-in approvals: strangers stay out of the user list until approved. In-memory database only. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";

async function main() {
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("access");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { AccessRequest, Notification, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const svc = await import("@/services/access-request.service");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const create = async (key: string, role: RoleKey) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const admin = await create("admin", "SUPER_ADMIN");
    const pm = await create("pm", "PROJECT_MANAGER");
    const emp = await create("emp", "EMPLOYEE");
    const google = (email: string, extra: any = {}) => ({ email, name: "New Person", sub: "g1", email_verified: true, ...extra });

    await check("a stranger is queued, gets no account, and approvers are told", async () => {
      const r = await svc.handleGoogleSignIn(google("stranger@gmail.com"));
      assert.deepEqual(r, { kind: "deny", reason: "pending" });
      assert.equal(await User.countDocuments({ email: "stranger@gmail.com" }), 0);
      assert.equal(await AccessRequest.countDocuments({ status: "PENDING" }), 1);
      const told = (await Notification.find({ title: /waiting for approval/ }).lean()).map((n) => String(n.recipient)).sort();
      assert.deepEqual(told, [admin, pm].sort());
    });
    await check("trying again does not duplicate the request or notify twice", async () => {
      await svc.handleGoogleSignIn(google("stranger@gmail.com"));
      assert.equal(await AccessRequest.countDocuments({}), 1);
      assert.equal((await AccessRequest.findOne({}).lean())!.attempts, 2);
      assert.equal(await Notification.countDocuments({ title: /waiting for approval/ }), 2);
    });
    await check("an unverified Google email is refused outright", async () => {
      const r = await svc.handleGoogleSignIn(google("fake@gmail.com", { email_verified: false }));
      assert.deepEqual(r, { kind: "deny", reason: "unverified" });
      assert.equal(await AccessRequest.countDocuments({ email: "fake@gmail.com" }), 0);
    });
    await check("an existing employee signs in; an inactive one does not", async () => {
      assert.deepEqual(await svc.handleGoogleSignIn(google("emp@example.test")), { kind: "allow", userId: emp });
      await User.updateOne({ _id: emp }, { status: "INACTIVE" });
      assert.deepEqual(await svc.handleGoogleSignIn(google("emp@example.test")), { kind: "deny", reason: "inactive" });
      await User.updateOne({ _id: emp }, { status: "ACTIVE" });
    });
    await check("only the allowed company domains may even ask", async () => {
      process.env.GOOGLE_ALLOWED_DOMAINS = "inbounderz.com";
      const r = await svc.handleGoogleSignIn(google("outsider@gmail.com"));
      assert.deepEqual(r, { kind: "deny", reason: "domain" });
      assert.equal(await AccessRequest.countDocuments({ email: "outsider@gmail.com" }), 0);
      const ok = await svc.handleGoogleSignIn(google("staff@inbounderz.com"));
      assert.deepEqual(ok, { kind: "deny", reason: "pending" });
      delete process.env.GOOGLE_ALLOWED_DOMAINS;
    });
    await check("an ordinary employee can neither see nor decide requests", async () => {
      const me = await as(emp);
      await assert.rejects(svc.listAccessRequests(me, "PENDING"), /permission/i);
    });
    const pending = async (email: string) => String((await AccessRequest.findOne({ email }).lean())!._id);
    await check("a Project Manager cannot hand out a role above their own", async () => {
      await assert.rejects(svc.approveAccess(await as(pm), await pending("stranger@gmail.com"), { role: "SUPER_ADMIN" }), /cannot give/i);
      await assert.rejects(svc.approveAccess(await as(pm), await pending("stranger@gmail.com"), { role: "PROJECT_MANAGER" }), /cannot give/i);
      assert.equal(await User.countDocuments({ email: "stranger@gmail.com" }), 0);
    });
    await check("approving creates the employee, who can then sign in", async () => {
      const done = await svc.approveAccess(await as(pm), await pending("stranger@gmail.com"), { role: "EMPLOYEE" });
      assert.equal(done.status, "APPROVED");
      const u: any = await User.findOne({ email: "stranger@gmail.com" }).populate("role").lean();
      assert.equal(u.role.key, "EMPLOYEE");
      assert.match(u.employeeId, /^IBZ-/);
      assert.equal(u.status, "ACTIVE");
      const again = await svc.handleGoogleSignIn(google("stranger@gmail.com"));
      assert.equal(again.kind, "allow");
      await assert.rejects(svc.approveAccess(await as(pm), done.id, { role: "EMPLOYEE" }), /already/i);
    });
    await check("rejecting keeps the person out, and reopening lets an approver reconsider", async () => {
      await svc.handleGoogleSignIn(google("nope@gmail.com"));
      const id = await pending("nope@gmail.com");
      await svc.rejectAccess(await as(admin), id, "Not ours");
      assert.deepEqual(await svc.handleGoogleSignIn(google("nope@gmail.com")), { kind: "deny", reason: "rejected" });
      assert.equal(await User.countDocuments({ email: "nope@gmail.com" }), 0);
      await svc.reopenAccess(await as(admin), id);
      assert.deepEqual(await svc.handleGoogleSignIn(google("nope@gmail.com")), { kind: "deny", reason: "pending" });
    });
    await check("the pending count only shows for approvers", async () => {
      assert.equal(await svc.pendingAccessCount(await as(emp)), 0);
      assert.ok((await svc.pendingAccessCount(await as(admin))) >= 1);
    });
    console.log(`\n${count}/${count} passed`);
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
