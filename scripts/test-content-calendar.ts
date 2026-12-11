/** Project content calendar: planning posts, who may do what, and reminders. In-memory database only. */
/* eslint-disable @typescript-eslint/no-explicit-any -- test inputs are built loosely on purpose */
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
  process.env.MONGODB_URI = server.getUri("calendar");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { ContentItem, Department, Notification, Project, ProjectMember, Task, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const cal = await import("@/services/content-calendar.service");
    const { createContentSchema, updateContentSchema } = await import("@/lib/validations/content-calendar");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const gfx = await Department.create({ name: "Design", code: "GFX" });
    const create = async (key: string, role: RoleKey) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department: gfx._id }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: String(u.department), permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const pm = await create("pm", "PROJECT_MANAGER");
    const asha = await create("asha", "EMPLOYEE");
    const ben = await create("ben", "EMPLOYEE");
    const watcher = await create("watcher", "EMPLOYEE");
    const outsider = await create("outsider", "EMPLOYEE");
    const project = await Project.create({ name: "Social", code: "PRJ-1", manager: pm, departments: [gfx._id], createdBy: pm, status: "ACTIVE" });
    const pid = String(project._id);
    for (const [user, projectRole] of [[asha, "MEMBER"], [ben, "MEMBER"], [watcher, "OBSERVER"]] as const) await ProjectMember.create({ project: project._id, user, department: gfx._id, projectRole, addedBy: pm });
    const post = (extra: Record<string, unknown> = {}) => createContentSchema.parse({ title: "Festival poster", date: "2026-12-24", people: [asha, ben], platforms: ["INSTAGRAM"], ...extra });

    let id = "";
    await check("a post can mention several people, and each is told", async () => {
      id = (await cal.createContent(await as(pm), pid, post())).id;
      assert.equal((await ContentItem.findById(id))!.remindOn, "2026-12-23");
      assert.equal(await Notification.countDocuments({ recipient: { $in: [asha, ben] }, entityType: "ContentItem" }), 2);
    });

    await check("a post on the 24th: quiet on the 22nd, reminds on the 23rd and the 24th, then shows as missed", async () => {
      assert.deepEqual(await cal.myReminders(await as(asha), "2026-12-22"), []);
      for (const [today, kind] of [["2026-12-23", "UPCOMING"], ["2026-12-24", "TODAY"], ["2026-12-25", "OVERDUE"]]) {
        for (const who of [asha, ben]) assert.deepEqual((await cal.myReminders(await as(who), today)).map((r) => r.kind), [kind], today);
      }
      assert.deepEqual(await cal.myReminders(await as(pm), "2026-12-24"), [], "people not mentioned get nothing");
    });

    await check("each reminder reaches the bell once, however often the app is opened", async () => {
      const mine = () => Notification.countDocuments({ recipient: asha, actionable: true, entityType: "ContentItem" });
      const before = await mine();
      assert.equal(before, 3);
      const u = await as(asha);
      await Promise.all([cal.myReminders(u, "2026-12-24"), cal.myReminders(u, "2026-12-24")]);
      assert.equal(await mine(), before);
    });

    await check("moving the date moves the reminder", async () => {
      await cal.updateContent(await as(asha), pid, id, updateContentSchema.parse({ date: "2026-12-30" }));
      assert.deepEqual(await cal.myReminders(await as(asha), "2026-12-24"), []);
      assert.equal((await cal.myReminders(await as(asha), "2026-12-29")).length, 1);
      const item = (await ContentItem.findById(id))!;
      assert.deepEqual([item.title, item.people.length, item.platforms.length], ["Festival poster", 2, 1], "a partial update keeps the rest");
    });

    await check("marking it posted stops the reminders", async () => {
      await cal.updateContent(await as(ben), pid, id, updateContentSchema.parse({ status: "POSTED" }));
      assert.deepEqual(await cal.myReminders(await as(asha), "2026-12-30"), []);
    });

    await check("the calendar shows posts, task due dates, missed posts and who can be mentioned", async () => {
      await cal.createContent(await as(asha), pid, post({ title: "Old reel", date: "2026-11-02", people: [asha] }));
      await Task.create({ taskNumber: "TSK-1", title: "Design banner", project: project._id, department: gfx._id, owner: asha, createdBy: pm, dueDate: new Date("2026-12-20T23:59:59Z") });
      const c = await cal.projectCalendar(await as(asha), pid, "2026-12", "2026-12-11");
      assert.deepEqual(c.items.map((i) => i.title), ["Festival poster"]);
      assert.deepEqual(c.tasks.map((t) => [t.title, t.date]), [["Design banner", "2026-12-20"]]);
      assert.deepEqual(c.missed.map((i) => i.title), ["Old reel"]);
      assert.deepEqual(c.people.map((p) => p.name), ["asha", "ben", "pm", "watcher"]);
    });

    await check("permissions: outsiders see nothing, observers can't plan, members can't delete others' posts", async () => {
      await assert.rejects(cal.projectCalendar(await as(outsider), pid, "2026-12", "2026-12-11"), /not found/i);
      await assert.rejects(cal.createContent(await as(watcher), pid, post()), /can't add/);
      await assert.rejects(cal.createContent(await as(pm), pid, post({ people: [outsider] })), /only mention people/);
      await assert.rejects(cal.deleteContent(await as(ben), pid, id), /Only the creator/);
      await cal.deleteContent(await as(pm), pid, id);
      assert.equal(await ContentItem.countDocuments({ _id: id }), 0);
    });

    await check("people are told, in plain words, when someone mentions them or changes their post", async () => {
      await Notification.deleteMany({});
      const made = (await cal.createContent(await as(pm), pid, post({ title: "New year reel", time: "17:30", people: [asha], notes: "Use the blue logo" }))).id;
      const [first] = await cal.myCalendarMessages(await as(asha));
      assert.equal(first.title, "pm mentioned you on a post");
      assert.equal(first.message, '"New year reel" · Social\nPost it on Thursday, 24 December at 5:30 PM\nNote: Use the blue logo');
      await cal.updateContent(await as(pm), pid, made, updateContentSchema.parse({ date: "2026-12-26", people: [asha, ben] }));
      const titles = async (who: string) => (await cal.myCalendarMessages(await as(who))).map((m) => m.title).sort();
      assert.deepEqual(await titles(asha), ["pm mentioned you on a post", "pm moved your post"]);
      assert.deepEqual(await titles(ben), ["pm mentioned you on a post"], "someone just added isn't also told it moved");
      await cal.updateContent(await as(pm), pid, made, updateContentSchema.parse({ title: "New year reel v2" }));
      assert.equal((await titles(asha)).length, 2, "renaming alone sends nothing");
      await cal.deleteContent(await as(pm), pid, made);
      assert.ok((await titles(ben)).includes("pm deleted your post"));
      assert.deepEqual(await titles(pm), [], "nobody is told about their own actions");
      await Notification.updateMany({ recipient: ben }, { isRead: true });
      assert.deepEqual(await titles(ben), [], "read messages don't come back");
    });

    await check("a mentioned person finds the post in their own list until it's posted", async () => {
      const made = (await cal.createContent(await as(pm), pid, post({ title: "Offer banner", date: "2027-01-15", people: [ben], notes: "Blue logo" }))).id;
      const mine = async (who: string) => (await cal.myPosts(await as(who), "2026-12-11")).filter((p) => p.id === made);
      const [found] = await mine(ben);
      assert.deepEqual([found.title, found.notes, found.createdBy?.name, found.kind, found.project.name], ["Offer banner", "Blue logo", "pm", "UPCOMING", "Social"]);
      assert.equal((await mine(asha)).length, 0);
      await cal.updateContent(await as(ben), pid, made, updateContentSchema.parse({ status: "POSTED" }));
      assert.equal((await mine(ben)).length, 0);
    });

    await check("an important post is flagged everywhere, and flagging one later tells its people", async () => {
      await Notification.deleteMany({});
      const made = (await cal.createContent(await as(pm), pid, post({ title: "Sale poster", date: "2027-02-01", people: [ben] }))).id;
      const mine = async () => (await cal.myPosts(await as(ben), "2026-12-11")).find((p) => p.id === made)!;
      assert.equal((await mine()).important, false);
      await cal.updateContent(await as(pm), pid, made, updateContentSchema.parse({ important: true }));
      assert.equal((await mine()).important, true);
      assert.ok((await cal.myCalendarMessages(await as(ben))).some((m) => m.title === "pm marked your post important"));
      await cal.updateContent(await as(pm), pid, made, updateContentSchema.parse({ title: "Sale poster v2" }));
      assert.equal((await mine()).important, true, "other edits keep the flag");
    });

    await check("bad input is refused", () => {
      assert.throws(() => post({ date: "2026-02-31" }));
      assert.throws(() => post({ people: [] }));
      assert.throws(() => post({ time: "25:00" }));
    });
    console.log(`${count} content calendar checks passed.`);
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
