import { BarChart3 } from 'lucide-react';
import { WorkspacePlaceholder } from '@/features/shell/components/WorkspacePlaceholder';

export default function ReportsPage() {
  return <WorkspacePlaceholder section="reports" icon={<BarChart3 className="h-5 w-5" />} />;
}
