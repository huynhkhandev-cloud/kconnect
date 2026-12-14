import { cn } from '@/lib/utils/cn.util';

export interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('kc-skeleton rounded-[var(--radius-sm)] h-4 w-full', className)}
    />
  );
}
