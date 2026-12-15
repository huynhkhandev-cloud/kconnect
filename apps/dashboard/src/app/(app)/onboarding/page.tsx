import { Suspense } from 'react';
import { Skeleton } from '@/components/ui';
import { OnboardingChecklist } from '@/features/workspaces/components/OnboardingChecklist';

export default function OnboardingPage() {
  return (
    <Suspense fallback={<Skeleton className="m-6 h-80" />}>
      <OnboardingChecklist />
    </Suspense>
  );
}
