import { Suspense } from 'react';
import { Skeleton } from '@/components/ui';
import { AuthCardShell } from '@/features/auth/components/AuthCardShell';
import { SignupForm } from '@/features/auth/components/SignupForm';

export default function SignupPage() {
  return (
    <AuthCardShell titleKey="signupTitle" descriptionKey="signupDescription">
      <Suspense fallback={<Skeleton className="h-64" />}>
        <SignupForm />
      </Suspense>
    </AuthCardShell>
  );
}
