import { z } from "zod";
import { objectId } from "./common";

/** The client's departments with the person responsible for each. The head is honoured only for the Project Manager or an Admin. */
export const syncClientDepartmentsSchema = z.object({
  departments: z.array(z.object({ department: objectId, requirements: z.string().trim().max(5000).optional().default(""), head: objectId.nullish() })).max(20),
});
