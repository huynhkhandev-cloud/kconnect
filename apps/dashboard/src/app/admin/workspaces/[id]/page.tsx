import { notFound } from 'next/navigation';
import { WorkspaceDetail } from '@/features/admin/WorkspaceDetail';
export default async function WorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9]{24}$/i.test(id)) notFound();
  return <WorkspaceDetail key={id} id={id} />;
}
