import { Suspense } from 'react';
import { Skeleton } from '@/components/ui';
import { AuthCardShell } from '@/features/auth/components/AuthCardShell';
import { ResetPasswordForm } from '@/features/auth/components/ResetPasswordForm';

export default function ResetPasswordPage() {
  return (
    <AuthCardShell titleKey="resetTitle" descriptionKey="resetDescription">
      <Suspense fallback={<Skeleton className="h-32" />}>
        <ResetPasswordForm />
      </Suspense>
    </AuthCardShell>
  );
}
