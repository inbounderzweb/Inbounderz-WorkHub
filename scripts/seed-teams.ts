/**
 * Test data: a full team in every department. For each department: a Department Head (created and assigned when
 * the department has none), one Team Leader reporting to the head, and three employees reporting to the Team
 * Leader (plus anyone already in the department who reported straight to the head). Goes through the app's own services as the Super Admin, so audit log and
 * notifications are written exactly as when done by hand.
 *
 *   npm run seed:teams
 *
 * Idempotent: people are found by email and only created when missing. New accounts use the password Aspirine@123.
 * Refuses to run in production.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- service inputs are built loosely, as in the test scripts */
import "./_env";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { subDays } from "date-fns";
import type { CurrentUser } from "@/lib/auth/current-user";

const require = createRequire(import.meta.url);
const marker = new Module(require.resolve("server-only"));
marker.exports = {};
marker.loaded = true;
require.cache[require.resolve("server-only")] = marker;

const PASSWORD = "Aspirine@123";
type Person = { name: string; designation: string; phone: string };
type Team = { code: string; head: Person; leader: Person; employees: Person[] };

const TEAMS: Team[] = [
  { code: "WEB", head: { name: "Anand Krishnan", designation: "Head of Web & Software Development", phone: "+91 9846012300" }, leader: { name: "Rohit Nambiar", designation: "Lead Developer", phone: "+91 9846012301" }, employees: [
    { name: "Divya Krishnan", designation: "Frontend Developer", phone: "+91 9846012302" },
    { name: "Ajay Mohan", designation: "Backend Developer", phone: "+91 9846012303" },
    { name: "Sneha Raghavan", designation: "Full-Stack Developer", phone: "+91 9846012304" },
  ] },
  { code: "GFX", head: { name: "Priya Varma", designation: "Creative Director", phone: "+91 9846012310" }, leader: { name: "Neha Joseph", designation: "Senior Graphic Designer", phone: "+91 9846012311" }, employees: [
    { name: "Fathima Shirin", designation: "UI/UX Designer", phone: "+91 9846012312" },
    { name: "Vishnu Prasad", designation: "Motion Graphics Designer", phone: "+91 9846012313" },
    { name: "Ashwin Shaji", designation: "Graphic Designer", phone: "+91 9846012314" },
  ] },
  { code: "SALES", head: { name: "Rahul Menon", designation: "Head of Sales", phone: "+91 9846012320" }, leader: { name: "Kiran Kumar", designation: "Sales Team Lead", phone: "+91 9846012321" }, employees: [
    { name: "Anu Mathew", designation: "Business Development Executive", phone: "+91 9846012322" },
    { name: "Sajid Ali", designation: "Inside Sales Executive", phone: "+91 9846012323" },
    { name: "Deepak Nair", designation: "Lead Generation Executive", phone: "+91 9846012324" },
  ] },
  { code: "DM", head: { name: "Anjali Krishnan", designation: "Head of Digital Marketing", phone: "+91 9846012330" }, leader: { name: "Meera Sasi", designation: "Digital Marketing Lead", phone: "+91 9846012331" }, employees: [
    { name: "Akhil Raj", designation: "SEO Specialist", phone: "+91 9846012332" },
    { name: "Gopika Nair", designation: "Social Media Executive", phone: "+91 9846012333" },
    { name: "Faisal Rahman", designation: "Performance Marketing Executive", phone: "+91 9846012334" },
  ] },
  { code: "VID", head: { name: "Joseph Mathew", designation: "Head of Video Production", phone: "+91 9846012340" }, leader: { name: "Jithin George", designation: "Lead Video Editor", phone: "+91 9846012341" }, employees: [
    { name: "Rahul Das", designation: "Videographer", phone: "+91 9846012342" },
    { name: "Ann Mary Thomas", designation: "Video Editor", phone: "+91 9846012343" },
    { name: "Nithin Raj", designation: "Video Editor", phone: "+91 9846012344" },
  ] },
  { code: "CCS", head: { name: "Lakshmi Pillai", designation: "Head of Content Strategy", phone: "+91 9846012350" }, leader: { name: "Parvathy Menon", designation: "Content Lead", phone: "+91 9846012351" }, employees: [
    { name: "Nikhil Varghese", designation: "Copywriter", phone: "+91 9846012352" },
    { name: "Reshma Babu", designation: "Content Strategist", phone: "+91 9846012353" },
    { name: "Aswin Kumar", designation: "Content Writer", phone: "+91 9846012354" },
  ] },
  { code: "IT", head: { name: "Suresh Babu", designation: "Head of IT & Infrastructure", phone: "+91 9846012360" }, leader: { name: "Sreejith Pillai", designation: "IT Team Lead", phone: "+91 9846012361" }, employees: [
    { name: "Arjun Suresh", designation: "Network Engineer", phone: "+91 9846012362" },
    { name: "Lijo Antony", designation: "IT Support Engineer", phone: "+91 9846012363" },
    { name: "Manu Thomas", designation: "System Administrator", phone: "+91 9846012364" },
  ] },
];

const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "")}@inbounderz.com`;

async function main() {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) throw new Error("Refusing to add test data in production. Pass --force if you really mean it.");
  const { connectDB } = await import("@/lib/db");
  const { getRoleByKey } = await import("@/lib/roles");
  const { Department, User } = await import("@/models");
  const access = await import("@/services/user-access.service");
  const employees = await import("@/services/employee.service");
  const departments = await import("@/services/department.service");
  await connectDB();

  const as = async (id: string): Promise<CurrentUser> => {
    const u: any = await User.findById(id).populate("role").lean();
    return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: u.designation ?? "", avatarUrl: u.avatarUrl ?? "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
  };
  const superRole = await getRoleByKey("SUPER_ADMIN");
  const adminDoc: any = await User.findOne({ role: superRole.id }).select("_id").lean();
  if (!adminDoc) throw new Error("No Super Admin found. Run `npm run seed` first.");
  const admin = await as(String(adminDoc._id));
  const employeeRole = await getRoleByKey("EMPLOYEE");
  const oid = (id: string) => new mongoose.Types.ObjectId(id);

  const created: { name: string; email: string; role: string; department: string; reportsTo: string }[] = [];
  const ensure = async (p: Person, role: "DEPARTMENT_HEAD" | "TEAM_LEADER" | "EMPLOYEE", dept: any, manager: string, managerName: string, joined: number): Promise<string> => {
    const email = emailOf(p.name);
    const found: any = await User.findOne({ email }).select("_id").lean();
    if (found) return String(found._id);
    const e = await employees.createEmployee(admin, {
      name: p.name, email, role, designation: p.designation, phone: p.phone, department: String(dept._id), reportingManager: manager || null,
      password: PASSWORD, status: "ACTIVE", employeeId: "", joiningDate: subDays(new Date(), joined).toISOString().slice(0, 10),
    } as any);
    created.push({ name: p.name, email, role: role === "DEPARTMENT_HEAD" ? "Department Head" : role === "TEAM_LEADER" ? "Team Leader" : "Employee", department: dept.name, reportsTo: managerName });
    return e.id;
  };

  for (const [i, team] of TEAMS.entries()) {
    const dept: any = await Department.findOne({ code: team.code }).populate("head", "name").lean();
    if (!dept) { console.log(`• ${team.code}: department not found, skipped`); continue; }
    let headId = dept.head ? String(dept.head._id) : "";
    let headName = dept.head?.name ?? team.head.name;
    if (!headId) {
      headId = await ensure(team.head, "DEPARTMENT_HEAD", dept, "", "—", 900 + i * 30);
      await departments.updateDepartment(admin, String(dept._id), { head: headId } as any);
      headName = team.head.name;
    }
    const leader = await ensure(team.leader, "TEAM_LEADER", dept, headId, headName, 500 + i * 20);
    const leaders = [...new Set([...(dept.teamLeaders ?? []).map(String), leader])];
    if (leaders.length !== (dept.teamLeaders ?? []).length) await departments.updateDepartment(admin, String(dept._id), { teamLeaders: leaders } as any);
    for (const [j, p] of team.employees.entries()) await ensure(p, "EMPLOYEE", dept, leader, team.leader.name, 120 + i * 15 + j * 40);
    // Employees already here who reported straight to the head now report to the Team Leader.
    const direct: any[] = await User.find({ department: dept._id, role: employeeRole.id, status: "ACTIVE", $or: [{ reportingManager: oid(headId) }, { reportingManager: null }] }).select("name").lean();
    for (const u of direct) {
      await employees.updateEmployee(admin, String(u._id), { reportingManager: leader } as any);
      console.log(`  ↳ ${u.name} now reports to ${team.leader.name}`);
    }
    const size = await User.countDocuments({ department: dept._id, status: "ACTIVE" });
    console.log(`✓ ${dept.name}: head ${headName}, team leader ${team.leader.name}, ${size} people`);
  }

  if (created.length) {
    console.log(`\nNew accounts (password ${PASSWORD}):`);
    console.table(created);
  } else console.log("\nEveryone already exists. Nothing new to add.");
}

main()
  .catch((err) => { console.error("✗ Failed:", err?.message ?? err, err?.details ?? err?.fieldErrors ?? ""); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
