'use client';

import type { ReactNode } from 'react';
import type { Permission, UserRole } from '@kconnect/shared';
import { useAuthStore } from '../store/auth.store';

export interface CanProps {
  permission?: Permission;
  anyOf?: Permission[];
  roles?: UserRole[];
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * UI permission gate matching backend RBAC (docs/10-dashboard.md, T1.13.5).
 * Always paired with backend guard enforcement.
 */
export function Can({ permission, anyOf, roles, fallback = null, children }: CanProps) {
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);

  if (!user) {
    return <>{fallback}</>;
  }
  if (roles && roles.length > 0 && !roles.includes(user.role)) {
    return <>{fallback}</>;
  }
  if (permission && !permissions.includes(permission)) {
    return <>{fallback}</>;
  }
  if (anyOf && anyOf.length > 0 && !anyOf.some((p) => permissions.includes(p))) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
