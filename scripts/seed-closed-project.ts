/**
 * Adds one finished project that involves EVERY department, then closes it. Everything goes through the
 * app's own services (the same code the screens call), acting as the real people: the Super Admin sets
 * department heads, the Project Manager creates the project and its tasks, employees work and log time,
 * heads review, and the Project Manager closes the project. So audit log, activity, notifications,
 * stages and Pychard numbers all come out exactly as if it had been done by hand.
 *
 *   npm run seed:closed-project
 *
 * Idempotent: people are found by email (created only when missing), and the project is skipped if it
 * already exists. New accounts use the demo password Demo@12345. Refuses to run in production.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- service inputs are built loosely, as in the test scripts */
import "./_env";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { addDays, setHours, startOfDay, subDays } from "date-fns";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";

// The services import "server-only"; outside Next.js it would throw, so stand in an empty module.
const require = createRequire(import.meta.url);
const marker = new Module(require.resolve("server-only"));
marker.exports = {};
marker.loaded = true;
require.cache[require.resolve("server-only")] = marker;

const PASSWORD = "Demo@12345";
const PROJECT_NAME = "Coastline Resorts Digital Launch";
const PM_EMAIL_FALLBACK_NAME = "megha";

type Person = { name: string; email: string; role: RoleKey; designation: string };
type Plan = {
  code: string;
  /** Existing head (found by name) or a new one. */
  head: { existing: string } | Person;
  /** Existing participant (found by name) or a new one. */
  member: { existing: string } | Person;
  /** [participant's task, head's task]: title, estimate, hours actually logged, checklist. */
  tasks: [Work, Work];
};
type Work = { title: string; description: string; estimate: number; logged: number; checklist: string[] };

const PLANS: Plan[] = [
  {
    code: "SALES",
    head: { name: "Rahul Menon", email: "rahul.menon@inbounderz.com", role: "DEPARTMENT_HEAD", designation: "Head of Sales" },
    member: { existing: "Deepak" },
    tasks: [
      { title: "Client requirement workshop and scope sign-off", description: "Run the kickoff workshop with Coastline Resorts and get the scope signed.", estimate: 10, logged: 11.5, checklist: ["Agenda shared", "Workshop held", "Scope document signed"] },
      { title: "Commercial proposal and payment schedule", description: "Final proposal, milestones and payment terms.", estimate: 6, logged: 5, checklist: ["Proposal approved internally", "Client approval received"] },
    ],
  },
  {
    code: "DM",
    head: { name: "Anjali Krishnan", email: "anjali.krishnan@inbounderz.com", role: "DEPARTMENT_HEAD", designation: "Head of Digital Marketing" },
    member: { name: "Faisal Rahman", email: "faisal.rahman@inbounderz.com", role: "EMPLOYEE", designation: "Performance Marketing Executive" },
    tasks: [
      { title: "Launch campaign setup (Google and Meta ads)", description: "Campaign structure, audiences, conversion tracking and launch.", estimate: 18, logged: 20, checklist: ["Tracking verified", "Audiences built", "Ads approved", "Campaign live"] },
      { title: "Digital marketing strategy and channel budget", description: "Channel mix, monthly budget split and KPIs.", estimate: 8, logged: 7.5, checklist: ["Budget split agreed", "KPIs agreed"] },
    ],
  },
  {
    code: "VID",
    head: { name: "Joseph Mathew", email: "joseph.mathew@inbounderz.com", role: "DEPARTMENT_HEAD", designation: "Head of Video Production" },
    member: { name: "Nithin Raj", email: "nithin.raj@inbounderz.com", role: "EMPLOYEE", designation: "Video Editor" },
    tasks: [
      { title: "Resort walkthrough video: shoot and edit", description: "60-second hero video and three 15-second cut-downs.", estimate: 24, logged: 26.5, checklist: ["Shot list approved", "Shoot done", "First cut", "Final export"] },
      { title: "Storyboard and shoot plan", description: "Storyboard, locations and crew plan.", estimate: 6, logged: 6, checklist: ["Storyboard approved"] },
    ],
  },
  {
    code: "GFX",
    head: { existing: "priyesh" },
    member: { name: "Sneha Nair", email: "sneha.nair@inbounderz.com", role: "EMPLOYEE", designation: "Graphic Designer" },
    tasks: [
      { title: "Brand refresh: logo lock-ups and social kit", description: "Updated logo lock-ups, colour palette and social media templates.", estimate: 20, logged: 18.5, checklist: ["Moodboard", "Logo lock-ups", "Social templates", "Brand guide PDF"] },
      { title: "Creative direction and design review", description: "Set the creative direction and review all launch creatives.", estimate: 8, logged: 9, checklist: ["Direction approved", "All creatives reviewed"] },
    ],
  },
  {
    code: "WEB",
    head: { existing: "vipin" },
    member: { name: "Arun Varghese", email: "arun.varghese@inbounderz.com", role: "EMPLOYEE", designation: "Full-Stack Developer" },
    tasks: [
      { title: "Booking website build and launch", description: "Responsive site with room booking, payments and CMS.", estimate: 40, logged: 44, checklist: ["Pages built", "Booking engine integrated", "Payments tested", "Launched"] },
      { title: "Technical architecture and code review", description: "Architecture, hosting plan and final code review.", estimate: 10, logged: 9.5, checklist: ["Architecture approved", "Code review done"] },
    ],
  },
  {
    code: "CCS",
    head: { name: "Lakshmi Pillai", email: "lakshmi.pillai@inbounderz.com", role: "DEPARTMENT_HEAD", designation: "Head of Content Strategy" },
    member: { name: "Aswin Kumar", email: "aswin.kumar@inbounderz.com", role: "EMPLOYEE", designation: "Content Writer" },
    tasks: [
      { title: "Website and campaign copy", description: "Copy for all website pages, ads and launch emails.", estimate: 16, logged: 15, checklist: ["Website copy", "Ad copy", "Launch emails"] },
      { title: "Content strategy and tone of voice", description: "Messaging pillars and tone of voice guide.", estimate: 6, logged: 6.5, checklist: ["Messaging pillars", "Tone of voice guide"] },
    ],
  },
  {
    code: "IT",
    head: { name: "Suresh Babu", email: "suresh.babu@inbounderz.com", role: "DEPARTMENT_HEAD", designation: "Head of IT & Infrastructure" },
    member: { name: "Manu Thomas", email: "manu.thomas@inbounderz.com", role: "EMPLOYEE", designation: "System Administrator" },
    tasks: [
      { title: "Hosting, domain, SSL and backups", description: "Production hosting, DNS, SSL certificates and daily backups.", estimate: 8, logged: 9, checklist: ["DNS switched", "SSL active", "Backups scheduled"] },
      { title: "Security and uptime monitoring sign-off", description: "Security checklist and uptime alerts before launch.", estimate: 4, logged: 4, checklist: ["Security checklist", "Uptime alerts"] },
    ],
  },
];

const isExisting = (p: { existing: string } | Person): p is { existing: string } => "existing" in p;

async function main() {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error("Refusing to add demo data in production. Pass --force if you really mean it.");
  }
  const { connectDB } = await import("@/lib/db");
  const { getRoleByKey } = await import("@/lib/roles");
  const { Department, Project, User } = await import("@/models");
  const access = await import("@/services/user-access.service");
  const employees = await import("@/services/employee.service");
  const departments = await import("@/services/department.service");
  const projects = await import("@/services/project.service");
  const tasks = await import("@/services/task.service");
  await connectDB();

  const as = async (id: string): Promise<CurrentUser> => {
    const u: any = await User.findById(id).populate("role").lean();
    return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: u.designation ?? "", avatarUrl: u.avatarUrl ?? "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
  };

  if (await Project.exists({ name: PROJECT_NAME })) {
    console.log(`• "${PROJECT_NAME}" already exists. Nothing to do.`);
    return;
  }
  const superRole = await getRoleByKey("SUPER_ADMIN");
  const adminDoc: any = await User.findOne({ role: superRole.id }).select("_id").lean();
  if (!adminDoc) throw new Error("No Super Admin found. Run `npm run seed` first.");
  const admin = await as(String(adminDoc._id));
  const pmRole = await getRoleByKey("PROJECT_MANAGER");
  const pmDoc: any = (await User.findOne({ role: pmRole.id, name: PM_EMAIL_FALLBACK_NAME }).select("_id name").lean()) ?? (await User.findOne({ role: pmRole.id }).select("_id name").lean());
  if (!pmDoc) throw new Error("No Project Manager found.");
  const pm = await as(String(pmDoc._id));
  console.log(`Project Manager: ${pm.name}`);

  /* 1. People: every department gets a head and a participant. */
  const deptByCode = new Map<string, any>();
  for (const d of await Department.find({ code: { $in: PLANS.map((p) => p.code) } }).lean()) deptByCode.set(d.code, d);
  const missing = PLANS.filter((p) => !deptByCode.has(p.code)).map((p) => p.code);
  if (missing.length) throw new Error(`Departments not found: ${missing.join(", ")}`);

  const created: { name: string; email: string; role: string; department: string }[] = [];
  const ensure = async (p: { existing: string } | Person, deptId: string, manager: string | null): Promise<string> => {
    if (isExisting(p)) {
      const u: any = await User.findOne({ name: p.existing }).select("_id").lean();
      if (!u) throw new Error(`Existing user "${p.existing}" not found`);
      return String(u._id);
    }
    const found: any = await User.findOne({ email: p.email }).select("_id").lean();
    if (found) return String(found._id);
    const e = await employees.createEmployee(admin, {
      name: p.name, email: p.email, role: p.role, designation: p.designation, department: deptId,
      reportingManager: manager, password: PASSWORD, status: "ACTIVE", phone: "", employeeId: "",
      joiningDate: subDays(new Date(), 200).toISOString().slice(0, 10),
    } as any);
    created.push({ name: p.name, email: p.email, role: p.role, department: deptByCode.get([...deptByCode.keys()].find((k) => String(deptByCode.get(k)._id) === deptId)!).name });
    return e.id;
  };

  const team = new Map<string, { dept: any; head: string; member: string }>();
  for (const plan of PLANS) {
    const dept = deptByCode.get(plan.code);
    const deptId = String(dept._id);
    const head = await ensure(plan.head, deptId, null);
    if (String(dept.head ?? "") !== head) {
      await departments.updateDepartment(admin, deptId, { head } as any);
      console.log(`✓ ${dept.name}: head set`);
    }
    const member = await ensure(plan.member, deptId, head);
    team.set(plan.code, { dept, head, member });
  }

  /* 2. The project, with every department and its people. */
  const today = startOfDay(new Date());
  const start = subDays(today, 42);
  const project = await projects.createProject(pm, {
    name: PROJECT_NAME,
    client: "Coastline Resorts",
    description: "Full digital launch for Coastline Resorts: brand refresh, booking website, launch video, content, campaigns and hosting. Every department took part.",
    notes: "Weekly status call on Mondays. Launch approved by the client.",
    status: "ACTIVE",
    priority: "HIGH",
    budget: 850000,
    approvalMode: "DEPARTMENT",
    departments: PLANS.map((p) => String(team.get(p.code)!.dept._id)),
    manager: pm.id,
    startDate: start.toISOString().slice(0, 10),
    endDate: today.toISOString().slice(0, 10),
    members: PLANS.flatMap((p) => {
      const t = team.get(p.code)!;
      const department = String(t.dept._id);
      return [{ user: t.head, department, projectRole: "LEAD" as const }, { user: t.member, department, projectRole: "MEMBER" as const }];
    }),
    departmentMessages: [],
    clientRef: null,
  } as any);
  console.log(`✓ Project ${project.code} · ${project.name} created`);

  /* 3. Milestones. */
  const milestones = [
    { title: "Discovery and scope sign-off", day: 10 },
    { title: "Design and content approved", day: 25 },
    { title: "Launch", day: 42 },
  ];
  const msIds: string[] = [];
  for (const m of milestones) {
    const ms: any = await projects.createMilestone(pm, project.id, { title: m.title, description: "", dueDate: addDays(start, m.day).toISOString().slice(0, 10), status: "PENDING" } as any);
    msIds.push(String(ms.id ?? ms._id));
  }

  /* 4. Work: each department's participant and head do their task, log time, and get it verified. */
  const iso = (d: Date) => d.toISOString();
  let totalHours = 0;
  for (const [i, plan] of PLANS.entries()) {
    const t = team.get(plan.code)!;
    const deptId = String(t.dept._id);
    for (const [k, work] of plan.tasks.entries()) {
      const owner = k === 0 ? t.member : t.head;
      const byHead = k === 1;
      // Spread the work across the project: planning first, delivery in the middle, sign-off near the end.
      const taskStart = addDays(start, 2 + i * 2 + (byHead ? 0 : 6));
      const due = addDays(taskStart, byHead ? 12 : 24);
      const ms = due <= addDays(start, 10) ? msIds[0] : due <= addDays(start, 25) ? msIds[1] : msIds[2];
      const { id } = await tasks.createTask(pm, {
        project: project.id, department: deptId, owner, title: work.title, description: work.description,
        priority: byHead ? "MEDIUM" : "HIGH", status: "TODO",
        startDate: taskStart.toISOString().slice(0, 10), dueDate: (due > today ? today : due).toISOString().slice(0, 10),
        estimatedHours: work.estimate, milestone: ms, checklist: work.checklist,
        collaborators: [], dependencies: [], approvalRequired: !byHead, approvalMode: "DEPARTMENT", requestProjectApproval: false,
      } as any);
      const worker = await as(owner);
      await tasks.changeTaskStatus(worker, id, "IN_PROGRESS", "");

      // Logged time: sessions of up to 4 hours, one per working day, from the task's start.
      let left = Math.round(work.logged * 60);
      let day = taskStart;
      while (left > 0) {
        const minutes = Math.min(240, left);
        const from = setHours(day, 10);
        const to = new Date(from.getTime() + minutes * 60_000);
        if (to.getTime() > Date.now()) break;
        await tasks.editTaskTime(worker, id, { startedAt: iso(from), endedAt: iso(to), reason: "" });
        left -= minutes;
        day = addDays(day, 1);
      }
      totalHours += work.logged;

      const detail = await tasks.getTask(worker, id);
      for (const item of detail.checklistItems ?? []) await tasks.updateChecklistItem(worker, id, item.id, { done: true });

      if (byHead) {
        await tasks.changeTaskStatus(worker, id, "COMPLETED", "Done.");
      } else {
        await tasks.changeTaskStatus(worker, id, "IN_REVIEW", "Ready for review.");
        await tasks.reviewTask(await as(t.head), id, "APPROVE", "Checked and approved.");
      }
      console.log(`  ✓ ${t.dept.name}: ${work.title}`);
    }
  }

  /* 5. Milestones done, then the Project Manager closes the project. */
  for (const id of msIds) await projects.updateMilestone(pm, project.id, id, { status: "COMPLETED" } as any);
  await projects.updateProject(pm, project.id, { status: "COMPLETED" } as any);
  const closed: any = await Project.findById(project.id).select("code name status").lean();
  console.log(`✓ ${closed.code} · ${closed.name} is now ${closed.status}`);
  console.log(`  ${PLANS.length} departments, ${PLANS.length * 2} people, ${PLANS.length * 2} tasks, ${totalHours} hours logged`);
  if (created.length) {
    console.log(`\nNew accounts (password ${PASSWORD}):`);
    console.table(created);
  }
}

main()
  .catch((err) => {
    console.error("✗ Failed:", err?.message ?? err, err?.details ?? "");
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
