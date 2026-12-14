import type { ServiceType } from "@/lib/constants";

/** A service the company offers, with the departments that deliver it and its default checklist. */
export type ServiceTypeDTO = {
  id: string;
  /** What requirements store: a built-in code (SMM, WEBSITE, ...) or CUSTOM:<name>. Never changes. */
  type: ServiceType;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  departments: { id: string; name: string; color: string }[];
  checklist: string[];
  /** Requirements that use it (removed ones excluded): shown before deleting. */
  usage?: number;
};
