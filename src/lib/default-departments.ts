import type { Types } from "mongoose";
import { connectDB } from "./db";
import { Counter, Department } from "@/models";

/**
 * Starter departments for a fresh install. They are inserted only once (tracked
 * by a marker document), so a Super Admin can delete any they don't need and
 * neither a restart nor re-running the seed will bring them back.
 */
const DEFAULT_DEPARTMENTS = [
  {
    code: "DM", name: "Digital Marketing", color: "#0891b2",
    jobRoles: [
      "Digital Marketing",
      "Performance Marketing",
      "Social Media Marketing",
      "Social Media Strategy",
      "Search Engine Optimization (SEO)",
      "Search Engine Marketing (SEM)",
      "Content Marketing",
      "Email Marketing",
      "Marketing Analytics & Strategy",
      "Lead Generation & Growth Marketing",
    ],
  },
  {
    code: "VID", name: "Video Production & Editing", color: "#dc2626",
    jobRoles: [
      "Video Editing",
      "Motion Graphics",
      "Video Production",
      "Animation & Visual Effects (VFX)",
      "Reels & Short-Form Content",
      "YouTube Content Production",
    ],
  },
  {
    code: "GFX", name: "Graphic Design & Creative", color: "#9333ea",
    jobRoles: [
      "Graphic Design",
      "Brand Identity Design",
      "UI/UX Design",
      "Social Media Creative Design",
      "Marketing & Advertising Design",
      "Illustration & Visual Design",
    ],
  },
  {
    code: "WEB", name: "Web & Software Development", color: "#16a34a",
    jobRoles: [
      "Frontend Development",
      "Backend Development",
      "Full-Stack Development",
      "Web Application Development",
      "Mobile App Development",
      "iOS App Development",
      "E-commerce Development",
      "SaaS Development",
      "Quality Assurance (QA) & Testing",
      "DevOps & Cloud Engineering",
    ],
  },
  {
    code: "SALES", name: "Sales & Business Development", color: "#ca8a04",
    jobRoles: [
      "Business Development",
      "Lead Generation",
      "Client Acquisition",
      "Sales Strategy",
      "Client Relationship Management (CRM)",
      "Account Management",
    ],
  },
  {
    code: "CCS", name: "Content & Creative Strategy", color: "#ea580c",
    jobRoles: [
      "Content Writing",
      "Copywriting",
      "Content Strategy",
      "Technical Writing",
      "SEO Content Writing",
      "Creative Strategy",
    ],
  },
  {
    code: "IT", name: "IT & Infrastructure", color: "#475569",
    jobRoles: [
      "IT Support",
      "Cloud Infrastructure",
      "Server Management",
      "Network Administration",
      "Cybersecurity",
      "System Administration",
    ],
  },
];
const MARKER = "seed:defaultDepartments";
const ROLES_MARKER = "seed:defaultJobRoles";

/** Returns how many departments were created (0 once the defaults have been seeded). */
export async function seedDefaultDepartments(createdBy: Types.ObjectId | null = null): Promise<number> {
  await connectDB();
  if (await Counter.exists({ _id: MARKER })) return 0;
  let created = 0;
  for (const d of DEFAULT_DEPARTMENTS) {
    const taken = await Department.exists({ $or: [{ code: d.code }, { name: d.name }] }).collation({ locale: "en", strength: 2 });
    if (taken) continue;
    await Department.create({ ...d, createdBy });
    created++;
  }
  // Upsert, so two instances starting together don't fail on the marker.
  await Counter.updateOne({ _id: MARKER }, { $set: { seq: 1 } }, { upsert: true });
  return created;
}

/**
 * Adds the starter job roles to the default departments, once. Only departments
 * with no job roles are filled, so a list an admin has entered is never replaced.
 * Returns how many departments were filled.
 */
export async function seedDefaultJobRoles(): Promise<number> {
  await connectDB();
  if (await Counter.exists({ _id: ROLES_MARKER })) return 0;
  let filled = 0;
  for (const d of DEFAULT_DEPARTMENTS) {
    const dept = await Department.findOne({ $or: [{ code: d.code }, { name: d.name }] })
      .collation({ locale: "en", strength: 2 })
      .select("jobRoles");
    if (!dept || dept.jobRoles?.length) continue;
    await Department.updateOne({ _id: dept._id }, { $set: { jobRoles: d.jobRoles } });
    filled++;
  }
  await Counter.updateOne({ _id: ROLES_MARKER }, { $set: { seq: 1 } }, { upsert: true });
  return filled;
}
