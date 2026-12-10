import "./_env";
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
const OUT = process.env.OUT!;
const { chromium } = createRequire(OUT + "/pw/")("playwright-core");
async function main() {
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = server.getUri("perf"); process.env.MONGODB_URI = uri;
  const { connectDB } = await import("@/lib/db"); const { getRoleByKey } = await import("@/lib/roles");
  const { Department, Project, ProjectMember, Task, User } = await import("@/models");
  await connectDB(); await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  const role = async (k: any) => (await getRoleByKey(k)).id;
  const hash = await bcrypt.hash("Perf#Pass123", 4);
  const depts = await Department.create(["Digital Marketing", "Graphic Design", "Web Development", "Video Production", "Sales", "IT"].map((name, i) => ({ name, code: `D${i}`, color: ["#0891b2", "#9333ea", "#16a34a", "#dc2626", "#ca8a04", "#475569"][i] })));
  const eRole = await role("EMPLOYEE");
  const admin = await User.create({ name: "Admin User", email: "admin.user@example.test", employeeId: "ADM1", passwordHash: hash, role: await role("SUPER_ADMIN"), status: "ACTIVE" });
  const people = await User.insertMany(Array.from({ length: 40 }, (_, i) => ({ name: `Person ${i}`, email: `p${i}@example.test`, employeeId: `E${i}`, passwordHash: hash, role: eRole, department: depts[i % 6]._id, status: "ACTIVE" })));
  const projects = await Project.insertMany(Array.from({ length: 8 }, (_, i) => ({ name: `Project ${i}`, code: `PRJ-${i}`, manager: admin._id, departments: depts.map((d) => d._id), createdBy: admin._id, status: "ACTIVE", startDate: new Date(Date.now() - 20 * 864e5), endDate: new Date(Date.now() + 25 * 864e5) })));
  const statuses = ["TODO", "IN_PROGRESS", "COMPLETED", "COMPLETED", "IN_REVIEW", "BACKLOG"];
  let n = 0; const tasks: any[] = [];
  for (const pr of projects) for (let i = 0; i < 50; i++) { const p = people[(n + i) % 40]; const status = statuses[(n + i) % 6]; tasks.push({ taskNumber: `TSK-${String(++n).padStart(5, "0")}`, title: `Task ${n} for ${pr.name}`, description: "d", project: pr._id, department: p.department, owner: p._id, status, priority: "MEDIUM", createdBy: admin._id, assignedBy: admin._id, completedAt: status === "COMPLETED" ? new Date() : null, dueDate: new Date(Date.now() + ((n % 20) - 8) * 864e5), estimatedHours: 4, actualHours: status === "COMPLETED" ? 5 : null, stage: null }); }
  await Task.insertMany(tasks);
  await ProjectMember.insertMany(projects.flatMap((pr) => people.map((p) => ({ project: pr._id, user: p._id, department: p.department, projectRole: "MEMBER", addedBy: admin._id }))));
  console.log("seeded:", await Task.countDocuments(), "tasks");
  const env = { ...process.env, MONGODB_URI: uri, NEXT_DIST_DIR: ".next-perf", AUTH_SECRET: "perf-secret-perf-secret-1234567890", AUTH_URL: "http://localhost:3992" };
  if (!process.env.SKIP_BUILD) { const t = Date.now(); execSync("node_modules/.bin/next build", { env, stdio: "pipe" }); console.log("build s:", Math.round((Date.now() - t) / 1000)); }
  const srv = spawn("node_modules/.bin/next", ["start", "-p", "3992"], { detached: true, env });
  await new Promise((r) => setTimeout(r, 4000));
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
  try {
    await page.goto("http://localhost:3992/login", { waitUntil: "networkidle" });
    await page.fill("#email", "admin.user@example.test"); await page.fill("#password", "Perf#Pass123");
    await page.click("button[type=submit]"); await page.waitForURL((u: URL) => !u.pathname.startsWith("/login"), { timeout: 60000 });
    const pid = String(projects[0]._id);
    const pages = ["/dashboard", "/projects", "/tasks", "/my-tasks", "/employees", "/departments", "/workload", "/tickets", "/clients", "/pychard", `/pychard/projects/${pid}`, `/projects/${pid}`];
    for (const round of [1, 2]) for (const path of pages) {
      const t0 = Date.now();
      await page.goto("http://localhost:3992" + path, { waitUntil: "networkidle", timeout: 120000 });
      const wall = Date.now() - t0;
      const m = await page.evaluate(() => { const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming; const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[]; const api = res.filter((r) => r.name.includes("/api/")).map((r) => `${new URL(r.name).pathname.replace(/[a-f0-9]{24}/g, ":id")}=${Math.round(r.duration)}ms`); const js = res.filter((r) => r.name.endsWith(".js") || r.name.includes(".js?")).reduce((n, r) => n + (r.transferSize || 0), 0); return { ttfb: Math.round(nav.responseStart - nav.requestStart), dcl: Math.round(nav.domContentLoadedEventEnd), api, jsKB: Math.round(js / 1024), reqs: res.length }; });
      if (round === 2) console.log(`${path.replace(pid, ":id").padEnd(28)} ttfb=${String(m.ttfb).padStart(4)}ms dcl=${String(m.dcl).padStart(4)}ms wall=${String(wall).padStart(5)}ms js=${m.jsKB}KB reqs=${m.reqs} | ${m.api.join(" ")}`);
    }
  } finally { await browser.close(); try { process.kill(-srv.pid!); } catch {} await mongoose.disconnect(); await server.stop(); }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
