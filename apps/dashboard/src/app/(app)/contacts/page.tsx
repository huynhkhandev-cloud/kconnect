import { Users } from 'lucide-react';
import { WorkspacePlaceholder } from '@/features/shell/components/WorkspacePlaceholder';

export default function ContactsPage() {
  return <WorkspacePlaceholder section="contacts" icon={<Users className="h-5 w-5" />} />;
}
