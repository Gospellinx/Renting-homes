import type { User } from "@supabase/supabase-js";

/**
 * Role rules for the whole app.
 *
 * Account types (user / agent / landlord / owner) are chosen by users themselves,
 * so they only decide which dashboard to show. They never grant admin rights.
 *
 * Admin rights come only from the server: the `user_roles` table or
 * `app_metadata.role`, which users cannot edit. Never read admin status from
 * `user_metadata`: any user can change it from the browser console.
 * The database enforces the same rule (see supabase/migrations/20261204_security_hardening.sql).
 */

/** Account types a user may choose for themselves. */
export const SELF_SERVICE_USER_TYPES = ["user", "agent", "landlord", "owner"] as const;
export type SelfServiceUserType = (typeof SELF_SERVICE_USER_TYPES)[number];

const managerTypes = new Set(["agent", "landlord", "owner", "property_owner", "company"]);

export const isSelfServiceUserType = (value: unknown): value is SelfServiceUserType =>
  typeof value === "string" && (SELF_SERVICE_USER_TYPES as readonly string[]).includes(value);

/** Maps older sign-up values onto the current account types. */
export const normalizeUserType = (value: unknown): SelfServiceUserType => {
  if (isSelfServiceUserType(value)) return value;
  if (value === "property_owner") return "owner";
  if (value === "company") return "agent";
  return "user";
};

/** Server-assigned admin flag on the session. The full check lives in AuthContext. */
export const hasAdminClaim = (user?: User | null) => user?.app_metadata?.role === "admin";

export const isManagerType = (userType?: unknown) =>
  typeof userType === "string" && managerTypes.has(userType);

export const getDashboardPath = (userType?: unknown, isAdmin = false) => {
  if (isAdmin) return "/admin";
  return isManagerType(userType) ? "/dashboard/manager" : "/dashboard/user";
};

export const getDashboardPathForUser = (user?: User | null, isAdmin = hasAdminClaim(user)) =>
  getDashboardPath(user?.user_metadata?.user_type, isAdmin);

/** @deprecated Use `isAdmin` from useAuth(); kept for older imports. */
export const isAdminUser = hasAdminClaim;
