import { redirect } from 'next/navigation';
import { currentUser } from '@/components/currentUser.server';
import { listModels, estimateMicro } from '@/server/billing';
import { LANGUAGES } from '@/server/ingest';
import { templateOptions } from '@/server/templates';
import { getSetting } from '@/server/db';
import TranslateForm from './TranslateForm';
import JobList from './JobList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Dịch tài liệu' };

export default async function AppPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const models = listModels({ enabledOnly: true }).map(m => ({
    id: m.id, label: m.label, description: m.description, vision: !!m.vision,
    input_price_per_m: m.input_price_per_m, output_price_per_m: m.output_price_per_m,
    page_micro: estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m }),
  }));
  return (
    <main className="wrap grid gap-6 py-4 sm:gap-8 sm:py-8 lg:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_440px] [&>*]:min-w-0">
      <TranslateForm models={models} languages={LANGUAGES} templates={templateOptions()} balance={user.balance_micro}
        maxMb={Number(getSetting('max_upload_mb')) || 50} />
      <JobList key={user.id} userId={user.id} />
    </main>
  );
}
