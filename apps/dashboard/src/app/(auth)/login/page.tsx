import { Suspense } from 'react';
import { Skeleton } from '@/components/ui';
import { AuthCardShell } from '@/features/auth/components/AuthCardShell';
import { LoginForm } from '@/features/auth/components/LoginForm';

export default function LoginPage() {
  return (
    <AuthCardShell titleKey="loginTitle" descriptionKey="loginDescription">
      <Suspense fallback={<Skeleton className="h-44" />}>
        <LoginForm />
      </Suspense>
    </AuthCardShell>
  );
}
