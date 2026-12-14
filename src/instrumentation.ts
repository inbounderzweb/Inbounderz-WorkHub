/** Runs once each time the server starts, before it accepts requests. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { seedDefaultDepartments, seedDefaultJobRoles } = await import("@/lib/default-departments");
    const created = await seedDefaultDepartments();
    if (created) console.log(`✓ Default departments: ${created} created`);
    const filled = await seedDefaultJobRoles();
    if (filled) console.log(`✓ Default job roles added to ${filled} department(s)`);
  } catch (err) {
    // The app must still start if the database is briefly unreachable; the next restart retries.
    console.error("✗ Could not seed default departments:", err instanceof Error ? err.message : err);
  }
}
