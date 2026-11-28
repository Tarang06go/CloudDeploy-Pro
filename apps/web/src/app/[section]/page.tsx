import { notFound } from 'next/navigation';
import Workspace from '../workspace';
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const name = ['Deployments', 'Compute', 'Observability', 'Infrastructure', 'Settings'].find(
    (n) => n.toLowerCase() === section
  );
  if (!name) notFound();
  return <Workspace section={name} />;
}
