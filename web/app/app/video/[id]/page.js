import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import { LANGUAGES } from '@/server/ingest';
import VideoView from './VideoView';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Thuyết minh video' };

export default async function VideoPage({ params }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(`/app/video/${encodeURIComponent(id)}`)}`);
  return <VideoView key={`${user.id}:${id}`} id={id} userId={user.id} langLabels={Object.fromEntries(LANGUAGES)} />;
}
