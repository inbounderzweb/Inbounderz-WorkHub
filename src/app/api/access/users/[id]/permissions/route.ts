import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { resetUserPermissionsSchema, setUserPermissionSchema } from "@/lib/validations/access";
import { resetUserPermissions, setUserPermission } from "@/services/user-access.service";

type Ctx = RouteContext<"/api/access/users/[id]/permissions">;

/** Grant, restrict or un-set one permission for one person. */
export const PUT = withAuth<Ctx>(
  async (req, ctx, user) => {
    const { id } = await ctx.params;
    assertObjectId(id);
    await setUserPermission(user, id, await parseBody(req, setUserPermissionSchema));
    return { ok: true };
  },
  { permission: "settings:manage" }
);

/** Remove all of this person's individual settings. */
export const DELETE = withAuth<Ctx>(
  async (req, ctx, user) => {
    const { id } = await ctx.params;
    assertObjectId(id);
    return resetUserPermissions(user, id, await parseBody(req, resetUserPermissionsSchema));
  },
  { permission: "settings:manage" }
);
