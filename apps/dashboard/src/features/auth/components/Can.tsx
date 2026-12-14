'use client';

import type { ReactNode } from 'react';
import type { Permission, UserRole } from '@kconnect/shared';
import { useAuthStore } from '../store/auth.store';

export interface CanProps {
  permission?: Permission;
  roles?: UserRole[];
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * UI convenience gate matching docs/10-dashboard.md §3.4.
 * Backend guards and policies remain the authoritative security boundary.
 */
export function Can({ permission, roles, fallback = null, children }: CanProps) {
  const user = useAuthStore((state) => state.user);
  const permissions = useAuthStore((state) => state.permissions);

  if (!user) {
    return <>{fallback}</>;
  }

  if (roles && roles.length > 0 && !roles.includes(user.role)) {
    return <>{fallback}</>;
  }

  if (permission && !permissions.includes(permission)) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
