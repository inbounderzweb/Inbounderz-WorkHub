"use client";

import { createContext, useContext } from "react";
import type { RoleKey } from "@/lib/constants";
import { hasPermission, setRuntimePermissions, type Permission } from "@/lib/permissions";
import { hasModule, type ModuleAccess, type ModuleKey } from "@/lib/modules";

/** The subset of the server-side CurrentUser that is safe to send to the browser. */
export type ClientUser = {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  designation: string;
  avatarUrl: string;
  role: RoleKey;
  roleName: string;
  departmentId: string | null;
  /** Effective permissions of this user's role, including the Super Admin's edits. */
  permissions: Permission[];
  /** Modules the user's department allows; `null` = unrestricted. */
  modules: ModuleAccess;
};

const UserContext = createContext<ClientUser | null>(null);

export function UserProvider({ user, children }: { user: ClientUser; children: React.ReactNode }) {
  // Same table the server uses, so every client-side hasPermission() reflects the edited matrix.
  setRuntimePermissions({ [user.role]: user.permissions });
  return <UserContext value={user}>{children}</UserContext>;
}

export function useCurrentUser(): ClientUser {
  const user = useContext(UserContext);
  if (!user) throw new Error("useCurrentUser must be used inside <UserProvider>");
  return user;
}

/** UI-only permission check. The server always re-validates. */
export function useCan(permission: Permission): boolean {
  return hasPermission(useCurrentUser().role, permission);
}

/** UI-only module check (department access). The server always re-validates. */
export function useHasModule(...anyOf: ModuleKey[]): boolean {
  return hasModule(useCurrentUser().modules, ...anyOf);
}
