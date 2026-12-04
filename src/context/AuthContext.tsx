import { createContext, useContext, useEffect, useState } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { hasAdminClaim } from "@/lib/dashboardPath";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAuthenticated: boolean;
  /** Server-verified admin status. Never derived from user-editable metadata. */
  isAdmin: boolean;
  /** True while admin status is still being checked for the current user. */
  roleLoading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Checks admin status against the server. The `user_roles` table can only be
 * written by admins (enforced by row-level security), and `app_metadata` only
 * with the service role key, so neither can be faked from the browser.
 * This only controls what the UI shows: the database enforces the same rule
 * on every request.
 */
const fetchIsAdmin = async (user: User): Promise<boolean> => {
  if (hasAdminClaim(user)) return true;

  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .eq("role", "admin")
    .maybeSingle();

  if (error) {
    if (import.meta.env.DEV) console.error("Admin role check failed:", error.message);
    return false;
  }

  return !!data;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [checkedAdminFor, setCheckedAdminFor] = useState<string | null>(null);

  useEffect(() => {
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setUser(newSession?.user ?? null);
      setLoading(false);
    });

    // THEN check for existing session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      setCheckedAdminFor(null);
      return;
    }

    let cancelled = false;
    fetchIsAdmin(user).then((result) => {
      if (cancelled) return;
      setIsAdmin(result);
      setCheckedAdminFor(user.id);
    });

    return () => {
      cancelled = true;
    };
    // Re-check only when the signed-in account changes, not on every token refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const signOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setSession(null);
    setIsAdmin(false);
    setCheckedAdminFor(null);
  };

  const roleLoading = !!userId && checkedAdminFor !== userId;

  const value: AuthContextType = {
    user,
    session,
    loading,
    isAuthenticated: !!user,
    isAdmin: !!userId && checkedAdminFor === userId && isAdmin,
    roleLoading,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// Separate export to avoid fast refresh conflicts
export const useAuthContext = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuthContext must be used within an AuthProvider");
  }
  return context;
};

// Convenience hook - replaces duplicate src/hooks/useAuth.ts
export const useAuth = useAuthContext;
