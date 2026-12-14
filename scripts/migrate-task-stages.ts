/**
 * Optional: fills in workflow stages (Pychard 3D) on existing project tasks that have none, from the stage
 * each task's department suggests. The app works without it; unstaged tasks show as "Unstaged".
 *
 *   npm run migrate:stages                     dry run (default): prints what would change, writes nothing
 *   npm run migrate:stages -- --apply          writes
 *   npm run migrate:stages -- --revert         dry run of the undo
 *   npm run migrate:stages -- --revert --apply undoes exactly what --apply set
 *
 * Idempotent, and it never overwrites a stage someone chose. Take a database backup before --apply.
 */
import "./_env";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import { migrateTaskStages, revertStageMigration } from "@/services/stage-migration";

const args = new Set(process.argv.slice(2));
const APPLY = args.has("--apply");

async function main() {
  await connectDB();
  if (args.has("--revert")) {
    const r = await revertStageMigration(APPLY);
    console.log(`${APPLY ? "Cleared" : "Would clear"} the stage on ${r.tasks} task(s) set by this migration.`);
  } else {
    const r = await migrateTaskStages(APPLY);
    console.log(`${APPLY ? "Updated" : "Dry run:"} ${r.projects} project(s), ${r.tasks} unstaged task(s).`);
    console.log(`  ${APPLY ? "Staged" : "Would stage"}: ${r.staged}`, r.byStage);
    console.log(`  Left unstaged (department suggests no stage): ${r.leftUnstaged}`);
    if (!APPLY) console.log("Nothing was written. Re-run with --apply to write.");
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await mongoose.disconnect();
  process.exit(1);
});
