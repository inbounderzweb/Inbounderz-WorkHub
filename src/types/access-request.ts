import type { RoleKey } from "@/lib/constants";

export type AccessRequestDTO = {
  id: string;
  email: string;
  name: string;
  picture: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  attempts: number;
  requestedAt: string;
  lastAttemptAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string;
};

export type AccessRequestList = {
  items: AccessRequestDTO[];
  counts: { PENDING: number; APPROVED: number; REJECTED: number };
  /** Roles the signed-in person may give. */
  roles: { key: RoleKey; name: string }[];
};
