import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import { LANGUAGES } from '@/server/ingest';
import { getSetting } from '@/server/db';
import VideoView from './VideoView';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Lồng tiếng video' };

export default async function VideoPage({ params }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(`/app/video/${encodeURIComponent(id)}`)}`);
  // Cùng cách tính với retention.js.
  const ttl = Math.min(6, Math.max(1, Number(getSetting('video_result_ttl_hours')) || 2));
  return <VideoView key={`${user.id}:${id}`} id={id} userId={user.id} langLabels={Object.fromEntries(LANGUAGES)} ttlHours={ttl} />;
}
