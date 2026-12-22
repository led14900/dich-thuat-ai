'use client';
/**
 * Giao diện chính của trang Dịch Cabin trực tiếp (/app/cabin).
 * Thiết kế đồng nhất navy + teal, tiếng Việt có dấu, không dùng animation lặp trên di động.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { CABIN_LANGUAGES } from '@/server/cabin/protocol';
import { credit } from '@/components/format';
import { fetchCabinJson, langLabel } from './cabinApi';
import { supportsTabAudio, supportsTabMute } from './audioCapture';
import { saveCabinSession } from './cabinStore';
import { useCabinSocket } from './useCabinSocket';
import TranscriptView from './TranscriptView';
import SubtitleFullscreen from './SubtitleFullscreen';
import CabinHistory from './CabinHistory';
import { LevelMeter, SessionTimer } from './SessionMeters';
import { resolveLeaving } from './leaveNotice';
import { cabinSpeechLang } from './speechPlayer';
import { useHasVoice } from '@/components/video/voices';
import PageTitle from '@/components/PageTitle';
import { IconMic } from '@/components/Icons';

const DEFAULT_CONFIG = {
  enabled: true,
  languages: CABIN_LANGUAGES,
  voices: ['Puck', 'Kore', 'Zephyr', 'Aoede'],
  credit_micro_per_min: 0,
  balance_micro: 0,
  max_minutes: 60,
  // Âm thanh tab kiểu phụ đề trực tiếp: {pipeline, credit_micro_per_min, languages}; null = tab chạy như micro.
  tab: null,
};

export default function CabinClient({ userId, initialBalanceMicro = 0 }) {
  const uid = useId();
  const [config, setConfig] = useState({ ...DEFAULT_CONFIG, balance_micro: initialBalanceMicro });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configErr, setConfigErr] = useState('');
  const [canUseTab, setCanUseTab] = useState(false);
  const [canMuteTab, setCanMuteTab] = useState(false);

  const [source, setSource] = useState('mic');
  const [targetLang, setTargetLang] = useState('en');
  const [voice, setVoice] = useState('Puck');
  const [sourceLang, setSourceLang] = useState('auto');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [saveNotice, setSaveNotice] = useState('');

  // Chỉ bật lựa chọn Âm thanh tab sau khi mount trên máy tính có getDisplayMedia.
  useEffect(() => {
    setCanUseTab(supportsTabAudio());
    setCanMuteTab(supportsTabMute());
  }, []);

  const handleSessionFinished = useCallback(async (record) => {
    // Lưu vào kho của tài khoản relay đã tính tiền; khác tài khoản của trang (vừa đổi ở tab khác) thì tải lại trang.
    const owner = record.viewer_id ?? userId;
    const switched = String(owner) !== String(userId);
    try {
      await saveCabinSession(owner, record);
      // Đã rời trang bằng menu giữa phiên: trang đích báo "Phiên đã dừng và được lưu".
      resolveLeaving('saved');
      if (switched) {
        window.location.reload();
        return;
      }
      setHistoryRefreshKey((k) => k + 1);
      if (record.pairs?.length > 0) {
        setSaveNotice(`Đã lưu bản ghi (${record.pairs.length} đoạn) vào lịch sử trên trình duyệt này.`);
      }
    } catch (e) {
      resolveLeaving('failed');
      setSaveNotice(`Phiên đã kết thúc nhưng chưa lưu được vào trình duyệt: ${e?.message || 'lỗi bộ nhớ'}`);
    }
  }, [userId]);

  const { voices } = config;
  // Âm thanh tab chạy kiểu phụ đề trực tiếp: giá, ngôn ngữ và cách đọc bản dịch khác với micro.
  const subtitleTab = source === 'tab' && !!config.tab;
  const languages = subtitleTab && config.tab.languages?.length ? config.tab.languages : config.languages;

  // Máy chủ báo giá đã đổi lúc bắt đầu (chưa trừ tiền): tải lại cấu hình để hiện giá mới.
  const loadConfigRef = useRef(null);
  const handleQuoteChanged = useCallback(() => { loadConfigRef.current?.(); }, []);

  const cabin = useCabinSocket({
    initialBalanceMicro,
    languages,
    onSessionFinished: handleSessionFinished,
    onQuoteChanged: handleQuoteChanged,
  });

  const loadConfig = useCallback(async () => {
    setConfigErr('');
    try {
      const d = await fetchCabinJson('/api/cabin/config');
      // Đã đổi sang tài khoản khác ở tab khác: tải lại để dùng đúng số dư và kho lịch sử.
      if (d.viewer_id != null && String(d.viewer_id) !== String(userId)) {
        window.location.reload();
        return;
      }
      const langs = Array.isArray(d.languages) && d.languages.length ? d.languages : CABIN_LANGUAGES;
      const voices = Array.isArray(d.voices) ? d.voices : [];
      setConfig({
        enabled: d.enabled !== false,
        languages: langs,
        voices,
        credit_micro_per_min: Number(d.credit_micro_per_min) || 0,
        balance_micro: typeof d.balance_micro === 'number' ? d.balance_micro : initialBalanceMicro,
        max_minutes: Number(d.max_minutes) || 60,
        tab: d.tab?.pipeline === 'subtitle' && Number(d.tab.credit_micro_per_min) > 0 ? d.tab : null,
      });
      if (typeof d.balance_micro === 'number') {
        cabin.syncBalance(d.balance_micro);
      }
      setVoice((prev) => {
        if (!voices.length) return '';
        return voices.includes(prev) ? prev : voices[0];
      });
      setConfigLoaded(true);
    } catch (e) {
      setConfigErr(e?.message || 'Chưa tải được cấu hình Dịch Cabin từ máy chủ.');
      setConfigLoaded(true);
    }
  }, [initialBalanceMicro, cabin.syncBalance, userId]);

  useEffect(() => {
    loadConfigRef.current = loadConfig;
    loadConfig();
  }, [loadConfig]);

  // Nếu thiết bị không hỗ trợ tab audio thì luôn giữ source = 'mic'.
  useEffect(() => {
    if (!canUseTab && source === 'tab') setSource('mic');
  }, [canUseTab, source]);

  // Đổi nguồn làm đổi danh sách ngôn ngữ đích: giữ lựa chọn nếu còn, không thì về ngôn ngữ đầu danh sách.
  useEffect(() => {
    const codes = languages.map((item) => (Array.isArray(item) ? item[0] : item.code));
    if (codes.length && !codes.includes(targetLang)) setTargetLang(codes.includes('en') ? 'en' : codes[0]);
  }, [languages, targetLang]);

  const configPrice = (subtitleTab ? Number(config.tab.credit_micro_per_min) : config.credit_micro_per_min) || 0;
  const effectivePrice = (cabin.isActive && cabin.pricePerMin) || configPrice;
  const effectiveBalance = cabin.balanceMicro;
  // Số phút máy chủ báo chỉ đúng cho phiên đang chạy; ngoài phiên thì tính lại theo giá của nguồn đang chọn.
  const estimatedMinutesLeft = cabin.isActive && cabin.minutesLeft !== null
    ? cabin.minutesLeft
    : (effectivePrice > 0 ? Math.floor(effectiveBalance / effectivePrice) : null);
  const insufficientBeforeStart = !cabin.isActive && configLoaded && config.enabled && effectivePrice > 0 && effectiveBalance < effectivePrice;
  const targetLangLabel = langLabel(targetLang, languages);
  // Phụ đề trực tiếp đọc bằng giọng trình duyệt: máy thiếu giọng của ngôn ngữ đích thì báo trước.
  const hasVoice = useHasVoice(cabinSpeechLang(targetLang), subtitleTab && cabin.playAudio);
  const missingVoice = subtitleTab && cabin.playAudio && hasVoice === false;
  const hideOnPhone = cabin.isActive ? 'max-sm:hidden' : '';

  // Hàm ổn định cho các component đã memo (khung lời thoại, phụ đề toàn màn hình).
  const cabinStop = cabin.stop;
  const stopSession = useCallback(() => cabinStop(), [cabinStop]);
  const openFullscreen = useCallback(() => setFullscreenOpen(true), []);
  const closeFullscreen = useCallback(() => setFullscreenOpen(false), []);

  function handleStartOrStop() {
    setSaveNotice('');
    if (cabin.isActive) {
      cabin.stop();
      return;
    }
    // Gửi kèm giá và kiểu phiên đang hiện: máy chủ không trừ tiền nếu giá đã đổi.
    cabin.start({
      source, targetLang, voice: subtitleTab ? '' : voice, sourceLang: subtitleTab ? sourceLang : '',
      price: configPrice, pipeline: subtitleTab ? 'subtitle' : 'voice',
    });
  }

  const statusMeta = {
    idle: { text: 'Sẵn sàng', cls: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400' },
    connecting: { text: 'Đang kết nối…', cls: 'bg-blue-50 text-blue-700', dot: 'bg-blue-500' },
    running: { text: 'Đang dịch trực tiếp', cls: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
    reconnecting: { text: 'Đang nối lại…', cls: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500' },
    stopping: { text: 'Đang hoàn tất bản dịch cuối…', cls: 'bg-slate-100 text-slate-700', dot: 'bg-slate-500' },
  }[cabin.status] || { text: cabin.status, cls: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400' };

  return (
    <main className={`wrap space-y-5 pt-4 sm:space-y-6 sm:pt-8 md:pb-8 ${cabin.isActive ? 'pb-20' : 'pb-4 sm:pb-8'}`}>
      {/* Tiêu đề & trạng thái phiên */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle Icon={IconMic} title="Dịch Cabin trực tiếp"
          desc="AI phiên dịch lời nói ngay trên trình duyệt: micro dịch theo từng câu, âm thanh tab hiện phụ đề trực tiếp. Lời nói chỉ lưu trên máy bạn." />

        <div
          role="status"
          aria-live="polite"
          data-testid="cabin-status"
          data-status={cabin.status}
          className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold ${statusMeta.cls}`}
        >
          <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
          <span>{statusMeta.text}</span>
        </div>
      </div>

      {/* Các cảnh báo trạng thái */}
      {configErr && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>{configErr}</span>
          <button type="button" onClick={loadConfig} className="inline-flex min-h-11 items-center px-2 font-semibold underline">Thử lại</button>
        </div>
      )}

      {configLoaded && !config.enabled && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Tính năng Dịch Cabin hiện đang tạm tắt bởi quản trị viên. Bạn vẫn có thể xem và tải các bản ghi cũ bên dưới.
        </div>
      )}

      {cabin.status === 'reconnecting' && (
        <div role="status" data-testid="cabin-reconnecting-banner" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Đang nối lại kết nối dịch AI…</b> Phiên vẫn được giữ tiếp mạch; âm thanh trong lúc nối lại sẽ được đệm tạm.
        </div>
      )}

      {(cabin.lowBalance || insufficientBeforeStart) && !cabin.outOfCredit && (
        <div role="alert" data-testid="cabin-low-balance-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>
            {insufficientBeforeStart
              ? 'Số dư hiện tại chưa đủ cho 1 phút dịch. Bạn hãy nạp thêm credit để bắt đầu.'
              : 'Số dư sắp hết (còn khoảng 1 phút). Phiên sẽ tự động dừng khi hết phần đã trả.'}
          </span>
          <Link href="/app/billing" className="btn-accent min-h-9 px-3.5 py-1.5 text-xs">
            Nạp credit
          </Link>
        </div>
      )}

      {cabin.outOfCredit && (
        <div role="alert" data-testid="cabin-out-of-credit-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-800">
          <div>
            <div className="font-semibold">Đã hết credit</div>
            <p className="mt-0.5 text-xs text-red-700">{cabin.error || 'Phiên dịch đã tự động dừng do hết số dư. Bạn hãy nạp thêm credit để tiếp tục.'}</p>
          </div>
          <Link href="/app/billing" className="btn-primary min-h-10 px-4 text-xs">
            Nạp credit ngay
          </Link>
        </div>
      )}

      {cabin.error && !cabin.outOfCredit && (
        <div role="alert" data-testid="cabin-error-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{cabin.error}</span>
          <button type="button" onClick={() => cabin.setError('')} className="text-xs font-semibold underline">
            Đóng
          </button>
        </div>
      )}

      {cabin.infoNotice && cabin.status !== 'reconnecting' && (
        <div role="status" className="rounded-xl border border-line bg-white px-4 py-2.5 text-sm text-muted">
          {cabin.infoNotice}
        </div>
      )}

      {saveNotice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {saveNotice}
        </div>
      )}

      {/* Thanh điều khiển chính. Đang dịch trên điện thoại: ẩn các ô đã khoá để chừa chỗ cho phần chữ dịch. */}
      <section className="card p-4 sm:p-5" aria-label="Điều khiển Dịch Cabin">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-12 xl:items-end">
          {/* Nguồn âm thanh */}
          <div className={`xl:col-span-3 ${hideOnPhone}`}>
            <span className="label">Nguồn âm thanh</span>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-paper p-1" role="group" aria-label="Chọn nguồn âm thanh">
              <button
                type="button"
                aria-pressed={source === 'mic'}
                disabled={cabin.isActive}
                onClick={() => setSource('mic')}
                className={`min-h-10 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-60 ${source === 'mic' ? 'bg-ink text-white' : 'text-ink hover:bg-white'}`}
              >
                Micro
              </button>
              {canUseTab ? (
                <button
                  type="button"
                  aria-pressed={source === 'tab'}
                  disabled={cabin.isActive}
                  onClick={() => setSource('tab')}
                  className={`min-h-10 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-60 ${source === 'tab' ? 'bg-ink text-white' : 'text-ink hover:bg-white'}`}
                >
                  Âm thanh tab
                </button>
              ) : (
                <span className="flex min-h-10 items-center justify-center rounded-md px-2 text-center text-xs text-muted">
                  Tab: chỉ máy tính
                </span>
              )}
            </div>
          </div>

          {/* Ngôn ngữ đích */}
          <div className={`xl:col-span-3 ${hideOnPhone}`}>
            <label htmlFor={`${uid}-lang`} className="label">Ngôn ngữ đích</label>
            <select
              id={`${uid}-lang`}
              value={targetLang}
              disabled={cabin.isActive}
              onChange={(e) => setTargetLang(e.target.value)}
              className="input disabled:bg-paper disabled:text-muted"
            >
              {languages.map((item) => {
                const [code, label] = Array.isArray(item) ? item : [item.code, item.label || item.code];
                return <option key={code} value={code}>{label}</option>;
              })}
            </select>
          </div>

          {/* Giọng đọc (micro) hoặc ngôn ngữ người nói (phụ đề âm thanh tab) */}
          {subtitleTab ? (
            <div className={`xl:col-span-2 ${hideOnPhone}`}>
              <label htmlFor={`${uid}-source-lang`} className="label">Người nói dùng</label>
              <select
                id={`${uid}-source-lang`}
                value={sourceLang}
                disabled={cabin.isActive}
                onChange={(e) => setSourceLang(e.target.value)}
                className="input disabled:bg-paper disabled:text-muted"
              >
                <option value="auto">Tự nhận diện</option>
                {CABIN_LANGUAGES.map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className={`xl:col-span-2 ${hideOnPhone}`}>
              <label htmlFor={`${uid}-voice`} className="label">Giọng đọc</label>
              <select
                id={`${uid}-voice`}
                value={voice}
                disabled={cabin.isActive || !voices.length}
                onChange={(e) => setVoice(e.target.value)}
                className="input disabled:bg-paper disabled:text-muted"
              >
                <option value="">Mặc định</option>
                {voices.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          )}

          {/* Công tắc Nghe bản dịch */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper/50 px-3 py-2 xl:col-span-2 xl:min-h-11">
            <span id={`${uid}-listen`} className="whitespace-nowrap text-sm font-medium text-ink">Nghe bản dịch</span>
            <button
              type="button"
              role="switch"
              aria-checked={cabin.playAudio}
              aria-labelledby={`${uid}-listen`}
              onClick={() => cabin.setPlayAudio(!cabin.playAudio)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors before:absolute before:-inset-2.5 before:content-[''] ${cabin.playAudio ? 'bg-accent-dark' : 'bg-slate-300'}`}
            >
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${cabin.playAudio ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
            </button>
          </div>

          {/* Nút Bắt đầu / Dừng */}
          <div className="flex gap-2 sm:col-span-2 xl:col-span-2">
            <button
              type="button"
              data-testid="cabin-toggle-btn"
              disabled={(!cabin.isActive && (!config.enabled || insufficientBeforeStart)) || cabin.status === 'stopping'}
              onClick={handleStartOrStop}
              className={`w-full ${cabin.isActive ? 'btn bg-red-600 text-white hover:bg-red-700' : 'btn-accent'}`}
            >
              {cabin.status === 'connecting'
                ? 'Đang kết nối…'
                : cabin.status === 'stopping'
                  ? 'Đang dừng…'
                  : cabin.isActive
                    ? 'Dừng phiên'
                    : 'Bắt đầu dịch'}
            </button>
          </div>
        </div>

        {/* Nhắc đeo tai nghe khi vừa thu micro vừa phát tiếng */}
        {source === 'mic' && cabin.playAudio && (
          <p className={`mt-3 rounded-lg bg-paper px-3 py-2 text-xs text-muted ${hideOnPhone}`}>
            Mẹo: Khi dùng <b>Micro</b> và bật <b>Nghe bản dịch</b>, bạn nên đeo tai nghe để giọng đọc không dội ngược vào micro.
          </p>
        )}

        {/* Vùng thông báo luôn có sẵn để trình đọc màn hình đọc khi nội dung thay đổi */}
        <div role="status" aria-atomic="true">
          {missingVoice && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Máy bạn chưa có giọng đọc {targetLangLabel} nên trình duyệt sẽ không đọc bản dịch. Bạn hãy tắt <b>Nghe bản dịch</b> để nghe tiếng gốc và đọc phụ đề, hoặc cài thêm giọng đọc trên máy.
            </p>
          )}
        </div>
        {!cabin.isActive && (
          <p className="mt-3 rounded-lg bg-accent/5 px-3 py-2 text-xs text-ink">
            {subtitleTab ? <><b>Phụ đề trực tiếp:</b> lời gốc hiện ngay khi người trong tab đang nói, bản dịch hiện theo từng câu sau khoảng 2–3 giây và không trễ dần. Bật <b>Nghe bản dịch</b> thì trình duyệt đọc bản dịch bằng giọng có sẵn trên máy bạn.</>
              : source === 'tab' ? <><b>Dịch đồng thời:</b> phụ đề và giọng đọc chạy theo từng cụm lời nói trong tab, không cần chờ hết câu.</>
                : <><b>Dịch theo câu:</b> nói hết một câu rồi dừng khoảng 1 giây, AI sẽ đọc bản dịch câu đó.</>}
          </p>
        )}

        {source === 'tab' && (
          <p className={`mt-2 rounded-lg bg-paper px-3 py-2 text-xs text-muted ${hideOnPhone}`} data-testid="cabin-tab-sound-hint">
            {cabin.playAudio
              ? missingVoice
                ? <>Đang bật <b>Nghe bản dịch</b> nhưng máy chưa có giọng đọc phù hợp, nên có thể bạn không nghe được cả tiếng gốc lẫn bản dịch. Tắt <b>Nghe bản dịch</b> để tiếng gốc phát bình thường.</>
                : (canMuteTab
                ? <>Đang bật <b>Nghe bản dịch</b>: tiếng gốc của tab được tắt trên máy này (tab vẫn được thu để dịch), bạn chỉ nghe giọng đọc bản dịch. Tắt <b>Nghe bản dịch</b> thì tiếng gốc phát lại bình thường và bạn đọc phụ đề.</>
                : <>Đang bật <b>Nghe bản dịch</b>: trình duyệt này không tự tắt được tiếng gốc của tab, bạn hãy tự tắt tiếng tab đó để không nghe chồng hai tiếng. Chrome và Edge trên máy tính tự tắt được.</>)
              : <>Đang tắt <b>Nghe bản dịch</b>: tiếng gốc của tab phát bình thường, bản dịch chỉ hiện bằng chữ.</>}
          </p>
        )}

        {source === 'tab' && !cabin.isActive && (
          <p className="mt-2 rounded-lg bg-paper px-3 py-2 text-xs text-muted">
            Khi trình duyệt mở hộp chọn tab (Zoom, Google Meet, YouTube…), bạn hãy chọn tab cần dịch và tick <b>Chia sẻ âm thanh tab</b>.
            {subtitleTab && <> Nếu biết trước người nói dùng tiếng gì, bạn chọn ở ô <b>Người nói dùng</b> để lời gốc được chép chính xác hơn.</>}
          </p>
        )}

        {/* Thanh thông số phiên & mức âm lượng */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-line pt-4 sm:grid-cols-4">
          <div className="min-w-0 rounded-lg bg-paper px-3 py-2">
            <div className="text-xs text-muted">Thời lượng phiên</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums [overflow-wrap:anywhere] text-ink" data-testid="cabin-timer">
              <SessionTimer store={cabin.secondsStore} />
            </div>
            <div className="text-[11px] text-muted">Tối đa {cabin.maxMinutes || config.max_minutes} phút/phiên</div>
          </div>

          <div className="min-w-0 rounded-lg bg-paper px-3 py-2">
            <div className="text-xs text-muted">Giá mỗi phút</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums [overflow-wrap:anywhere] text-ink">
              {effectivePrice > 0 ? `${credit(effectivePrice)} credit` : '—'}
            </div>
            <div className="text-[11px] text-muted">Đã tính: {credit(cabin.chargedMicro)} credit</div>
          </div>

          <div className="min-w-0 rounded-lg bg-paper px-3 py-2">
            <div className="text-xs text-muted">Số dư của bạn</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums [overflow-wrap:anywhere] text-accent-deep" data-testid="cabin-balance">
              {credit(effectiveBalance, 2)} credit
            </div>
            <Link href="/app/billing" className="inline-flex min-h-9 items-center text-xs font-medium text-accent-dark underline">Nạp thêm credit</Link>
          </div>

          <div className="min-w-0 rounded-lg bg-paper px-3 py-2">
            <div className="text-xs text-muted">Còn lại ước tính</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums [overflow-wrap:anywhere] text-ink">
              {estimatedMinutesLeft !== null ? `~${estimatedMinutesLeft} phút` : '—'}
            </div>
            {cabin.isActive ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <LevelMeter store={cabin.levelStore} />
                <button
                  type="button"
                  onClick={cabin.toggleMicMuted}
                  className="min-h-10 rounded-md border border-line bg-white px-2 text-xs font-semibold text-ink hover:bg-paper"
                >
                  {source === 'tab' ? (cabin.micMuted ? 'Nghe lại tab' : 'Tạm ngừng nghe tab') : (cabin.micMuted ? 'Bật lại mic' : 'Tạm tắt mic')}
                </button>
              </div>
            ) : (
              <div className="text-[11px] text-muted">Hoàn giây dư theo khối 10 giây</div>
            )}
          </div>
        </div>
      </section>

      {/* Khung chữ gốc / chữ dịch song song */}
      <TranscriptView
        pairs={cabin.pairs}
        targetLangLabel={targetLangLabel}
        isActive={cabin.isActive}
        stopping={cabin.status === 'stopping'}
        onStop={stopSession}
        onOpenFullscreen={openFullscreen}
      />

      {/* Lịch sử phiên lưu trên trình duyệt */}
      <CabinHistory
        userId={userId}
        refreshKey={historyRefreshKey}
        languages={languages}
      />

      {/* Điện thoại, đang dịch: đồng hồ và nút Dừng luôn trong tầm tay, ngay trên thanh tab dưới cùng. */}
      {cabin.isActive && (
        <div role="group" aria-label="Điều khiển phiên đang chạy" data-testid="cabin-phone-bar"
          className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 border-t border-line bg-white/95 backdrop-blur md:hidden">
          <div className="mx-auto flex max-w-md items-center gap-2 px-3 py-1.5">
            <span className={`h-2 w-2 shrink-0 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
            <span className="mr-auto text-base font-bold tabular-nums text-ink"><SessionTimer store={cabin.secondsStore} /></span>
            <button type="button" onClick={cabin.toggleMicMuted} aria-pressed={cabin.micMuted}
              className={`min-h-11 rounded-lg border px-3 text-sm font-semibold ${cabin.micMuted ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-line bg-white text-ink'}`}>
              {source === 'tab' ? (cabin.micMuted ? 'Nghe lại tab' : 'Ngừng nghe tab') : (cabin.micMuted ? 'Bật mic' : 'Tắt mic')}
            </button>
            <button type="button" onClick={stopSession} disabled={cabin.status === 'stopping'}
              className="min-h-11 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-60">
              {cabin.status === 'stopping' ? 'Đang dừng…' : 'Dừng'}
            </button>
          </div>
        </div>
      )}

      {/* Lớp phủ phụ đề toàn màn hình */}
      <SubtitleFullscreen
        open={fullscreenOpen}
        onClose={closeFullscreen}
        pairs={cabin.pairs}
        status={cabin.status}
        secondsStore={cabin.secondsStore}
        targetLangLabel={targetLangLabel}
        onStop={cabin.isActive ? stopSession : undefined}
      />
    </main>
  );
}
