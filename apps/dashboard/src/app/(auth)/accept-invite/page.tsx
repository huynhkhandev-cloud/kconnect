import { Suspense } from 'react';
import { Skeleton } from '@/components/ui';
import { AuthCardShell } from '@/features/auth/components/AuthCardShell';
import { AcceptInviteForm } from '@/features/auth/components/AcceptInviteForm';

export default function AcceptInvitePage() {
  return (
    <AuthCardShell titleKey="inviteTitle" descriptionKey="inviteDescription">
      <Suspense fallback={<Skeleton className="h-44" />}>
        <AcceptInviteForm />
      </Suspense>
    </AuthCardShell>
  );
}
