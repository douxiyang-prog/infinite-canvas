import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";

import { useUserStore } from "@/stores/use-user-store";

export function RequireModule({ module, children }: { module: "cgtw" | "editor"; children: ReactNode }) {
    const user = useUserStore((state) => state.user);
    if (!user) return <Navigate to="/login" replace />;
    const allowed = user.role === "admin" || (module === "cgtw" ? user.canUseCgtw : user.canUseEditor);
    return allowed ? <>{children}</> : <Navigate to="/" replace />;
}
