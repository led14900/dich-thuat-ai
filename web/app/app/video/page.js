import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import { LANGUAGES } from '@/server/ingest';
import { getSetting } from '@/server/db';
import { separationAvailable, vieneuAvailable, cloneAvailable } from '@/server/video';
import VideoForm from './VideoForm';
import VideoList from './VideoList';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Thuyết minh video',
  description: 'Dán link YouTube hoặc tải video lên: chép lời, dịch phụ đề và đọc thuyết minh.',
};

export default async function VideoHome() {
  const user = await currentUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent('/app/video')}`);
  return (
    <main className="wrap grid gap-6 py-4 sm:gap-8 sm:py-8 lg:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_440px] [&>*]:min-w-0">
      <VideoForm userId={user.id} languages={LANGUAGES} balance={user.balance_micro}
        maxMb={Number(getSetting('video_max_upload_mb')) || 500}
        maxMinutes={Number(getSetting('video_max_minutes')) || 120}
        partMinutes={Math.max(1, Math.round((Number(getSetting('video_part_seconds')) || 300) / 30)) / 2}
        separation={separationAvailable()} vieneu={vieneuAvailable()} clone={cloneAvailable()}
        respell={getSetting('video_vieneu_respell') !== '0'} />
      <VideoList key={user.id} userId={user.id} />
    </main>
  );
}
