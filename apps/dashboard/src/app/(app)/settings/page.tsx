import { Settings } from 'lucide-react';
import { WorkspacePlaceholder } from '@/features/shell/components/WorkspacePlaceholder';

export default function SettingsPage() {
  return <WorkspacePlaceholder section="settings" icon={<Settings className="h-5 w-5" />} />;
}
