/** Service types and who hears about them: real services against a disposable in-memory replica set. */
/* eslint-disable @typescript-eslint/no-explicit-any -- test inputs are built loosely on purpose */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";

async function main() {
  delete process.env.REQUIREMENT_DISPATCH_ENABLED;
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("services");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Client, Department, Notification, ServiceTypeOption, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const st = await import("@/services/service-type.service");
    const req = await import("@/services/requirement.service");
    const dispatch = await import("@/services/requirement-dispatch.service");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };

    // The real department names, so the default matching is tested on them.
    const names = ["Digital Marketing", "Video Production & Editing", "Graphic Design & Creative", "Web & Software Development", "Sales & Business Development", "Content & Creative Strategy", "IT & Infrastructure"];
    const depts: Record<string, any> = {};
    for (const [i, name] of names.entries()) depts[name] = await Department.create({ name, code: `D${i}` });
    const admin = await create("admin", "SUPER_ADMIN");
    const pm = await create("pm", "PROJECT_MANAGER");
    const heads: Record<string, string> = {};
    for (const name of names) {
      heads[name] = await create(`head-${depts[name].code}`, "DEPARTMENT_HEAD", depts[name]._id);
      await Department.updateOne({ _id: depts[name]._id }, { head: heads[name] });
    }
    const webLead = await create("weblead", "TEAM_LEADER", depts["Web & Software Development"]._id);
    await Department.updateOne({ _id: depts["Web & Software Development"]._id }, { teamLeaders: [webLead] });
    // A service type added before this change (no key): it must keep working.
    await ServiceTypeOption.collection.insertOne({ name: "Email Marketing", nameKey: "email marketing", createdBy: null, createdAt: new Date(), updatedAt: new Date() });

    const byType = async () => Object.fromEntries((await st.listServiceTypes({ all: true })).map((s) => [s.type, s]));

    await check("the six services become editable defaults, matched to the right departments", async () => {
      const t = await byType();
      assert.deepEqual(Object.keys(t).filter((k) => !k.startsWith("CUSTOM:")).sort(), ["QUICK_WORK", "SEM", "SEO", "SMM", "VIDEO", "WEBSITE"]);
      assert.ok(Object.values(t).filter((s) => s.isDefault).length === 6);
      assert.deepEqual(t.WEBSITE.departments.map((d) => d.name), ["Web & Software Development", "Graphic Design & Creative", "IT & Infrastructure"]);
      assert.deepEqual(t.VIDEO.departments.map((d) => d.name), ["Video Production & Editing"]);
      assert.deepEqual(t.SMM.departments.map((d) => d.name), ["Digital Marketing", "Graphic Design & Creative", "Content & Creative Strategy"]);
      assert.ok(!t.SEM.departments.some((d) => d.name.startsWith("Sales")), "Sales & Business Development is not a marketing department");
      assert.ok(t.WEBSITE.checklist.length > 3);
      assert.ok(t["CUSTOM:Email Marketing"], "an older added service gets its key");
      await st.ensureServiceTypes();
      assert.equal(await ServiceTypeOption.countDocuments(), 7, "running again adds nothing");
    });

    await check("only a Super Admin manages services; name clashes and deleted names are explained", async () => {
      await assert.rejects(st.createServiceType(await as(pm), { name: "Podcast" }), /Super Admin/);
      const podcast = await st.createServiceType(await as(admin), { name: "Podcast", departments: [String(depts["Video Production & Editing"]._id)], checklist: ["Script", " Script ", "Record", ""] });
      assert.equal(podcast.type, "CUSTOM:Podcast");
      assert.deepEqual(podcast.checklist, ["Script", "Record"], "blank and repeated items dropped");
      await assert.rejects(st.createServiceType(await as(admin), { name: "podcast" }), /already exists/);
      await assert.rejects(st.createServiceType(await as(admin), { name: "Website Development" }), /already exists/);
      await st.deleteServiceType(await as(admin), podcast.id);
      await assert.rejects(st.createServiceType(await as(admin), { name: "Podcast" }), /Restore it/);
      const back = await st.updateServiceType(await as(admin), podcast.id, { isActive: true });
      assert.equal(back.isActive, true);
      await assert.rejects(st.updateServiceType(await as(admin), podcast.id, { departments: [String(new mongoose.Types.ObjectId())] }), /no longer exists/);
    });

    const client = await Client.create({ name: "Acme", clientCode: "CL-1", contactPerson: "A", email: "a@acme.test", salesOwner: pm, createdBy: pm, status: "ACTIVE" } as any);
    const ctx = async (): Promise<any> => ({ actor: await as(pm), client, session: undefined, approved: [] });
    const draft = (serviceType: string, status = "INTERESTED") => ({ serviceType, status, currency: "INR", proposedBudget: null, adSpend: null, agencyFee: null, config: {}, summary: "5 pages" }) as any;

    await check("a deleted default is no longer offered for new requirements, but existing ones keep it", async () => {
      const t = await byType();
      const [kept] = await req.insertRequirements(await ctx(), [draft("SEO")]);
      await st.deleteServiceType(await as(admin), t.SEO.id);
      await assert.rejects(req.insertRequirements(await ctx(), [draft("SEO")]), /no longer offered/);
      assert.equal((await st.listServiceTypes()).some((s) => s.type === "SEO"), false, "hidden from the picker");
      assert.equal((await byType()).SEO.usage, 1, "the Settings screen shows it is still used");
      assert.ok(kept._id);
      await st.updateServiceType(await as(admin), t.SEO.id, { isActive: true });
    });

    await check("an approved service notifies only the departments that deliver it, with the checklist", async () => {
      await Notification.deleteMany({});
      const c = await ctx();
      await req.insertRequirements(c, [draft("WEBSITE", "APPROVED"), draft("VIDEO", "QUOTED")]);
      assert.deepEqual(c.approved.map((a: any) => a.serviceType), ["WEBSITE"], "only the approved one");
      await st.announceApprovedServices(await as(pm), client, c.approved);
      const got = (await Notification.find().lean()).map((n: any) => String(n.recipient));
      const expected = [heads["Web & Software Development"], webLead, heads["Graphic Design & Creative"], heads["IT & Infrastructure"]];
      assert.deepEqual(got.sort(), expected.sort());
      assert.ok(!got.includes(heads["Sales & Business Development"]) && !got.includes(heads["Video Production & Editing"]));
      const n: any = await Notification.findOne({ recipient: heads["Web & Software Development"] }).lean();
      assert.match(n.title, /Acme approved Website Development/);
      assert.match(n.message, /Checklist: Sitemap and wireframes approved/);
    });

    await check("a status change to Approved counts once; staying Approved does not notify again", async () => {
      const [r] = await req.insertRequirements(await ctx(), [draft("CUSTOM:Podcast", "QUOTED")]);
      const approve = { id: String(r._id), serviceType: "CUSTOM:Podcast", status: "APPROVED", currency: "INR", proposedBudget: 1000, config: { description: "Weekly episode" } } as any;
      const c = await ctx();
      await req.syncRequirementsInTransaction(c, [approve]);
      assert.deepEqual(c.approved.map((a: any) => a.serviceType), ["CUSTOM:Podcast"]);
      const again = await ctx();
      await req.syncRequirementsInTransaction(again, [approve]);
      assert.equal(again.approved.length, 0);
    });

    await check("a service with no delivering department notifies nobody", async () => {
      await Notification.deleteMany({});
      await st.announceApprovedServices(await as(pm), client, [{ serviceType: "QUICK_WORK" }]);
      assert.equal(await Notification.countDocuments(), 0);
    });

    await check("'Send services to departments' is switched off; nothing new can be sent", async () => {
      const list = await dispatch.listDispatches(await as(pm), String(client._id));
      assert.equal(list.canSend, false);
      await assert.rejects(dispatch.dispatchRequirement(await as(pm), String(client._id), String(new mongoose.Types.ObjectId()), { items: [] } as any), /switched off/);
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} service type checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
