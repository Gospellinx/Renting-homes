import { Navigate, useLocation } from "react-router-dom";
import { useAuthContext } from "@/context/AuthContext";
import { Loader2 } from "lucide-react";
import { getDashboardPath, isManagerType } from "@/lib/dashboardPath";

type RouteRole = "user" | "manager";

interface ProtectedRouteProps {
  children: React.ReactNode;
  /** Which dashboard group may open this page. Admins may open any of them. */
  allowedRoles?: RouteRole[];
  /** Only server-verified admins. */
  requireAdmin?: boolean;
  requireOnboarding?: boolean;
}

/**
 * Route guards only decide what the browser shows. The real protection is the
 * database's row-level security, which checks every request on the server.
 */
export function ProtectedRoute({
  children,
  allowedRoles,
  requireAdmin = false,
  requireOnboarding = true,
}: ProtectedRouteProps) {
  const { isAuthenticated, loading, roleLoading, user, isAdmin } = useAuthContext();
  const location = useLocation();

  if (loading || (isAuthenticated && roleLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
  }

  if (requireAdmin) {
    return isAdmin ? <>{children}</> : <Navigate to="/" replace />;
  }

  if (requireOnboarding && !isAdmin && !user?.user_metadata?.onboarding_completed) {
    return <Navigate to="/onboarding" replace />;
  }

  if (allowedRoles?.length && !isAdmin) {
    const userType = user?.user_metadata?.user_type;
    const group: RouteRole = isManagerType(userType) ? "manager" : "user";

    if (!allowedRoles.includes(group)) {
      return <Navigate to={getDashboardPath(userType)} replace />;
    }
  }

  return <>{children}</>;
}
