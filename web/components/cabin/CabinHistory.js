'use client';
/**
 * Lịch sử các phiên Dịch Cabin lưu trên trình duyệt (IndexedDB riêng dichai-cabin-u<userId>).
 * Hỗ trợ phân trang (components/Pager.js), xem lại từng cặp câu, tải .md / .txt, xoá từng phiên hoặc xoá hết.
 * Đồng thời có tab phụ "Đối soát máy chủ" gọi GET /api/cabin/sessions nếu muốn kiểm tra phí đã trừ.
 */
import { memo, useCallback, useEffect, useState } from 'react';
import Pager from '@/components/Pager';
import { credit, dt } from '@/components/format';
import {
  listCabinSessions,
  deleteCabinSession,
  clearCabinSessions,
  buildSessionMarkdown,
  buildSessionText,
  sessionFileBase,
  downloadTextFile,
} from './cabinStore';
import {
  fetchCabinJson,
  formatDuration,
  langLabel,
  sourceLabel,
  endReasonInfo,
} from './cabinApi';

const LOCAL_PAGE_SIZE = 10;
const SERVER_PAGE_SIZE = 10;

// Trang Cabin vẽ lại mỗi khi có chữ mới trong phiên: lịch sử chỉ vẽ lại khi props của nó đổi.
export default memo(CabinHistory);

function CabinHistory({ userId, refreshKey = 0, languages = [] }) {
  const [tab, setTab] = useState('local'); // local | server
  const [sessions, setSessions] = useState(null);
  const [localPage, setLocalPage] = useState(1);
  const [expandedId, setExpandedId] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // Đối soát máy chủ (GET /api/cabin/sessions)
  const [serverData, setServerData] = useState(null);
  const [serverPage, setServerPage] = useState(1);
  const [serverErr, setServerErr] = useState('');

  const loadLocal = useCallback(async () => {
    setErr('');
    try {
      const list = await listCabinSessions(userId);
      setSessions(list);
    } catch (e) {
      setErr(e?.message || 'Không đọc được lịch sử phiên trong trình duyệt.');
      setSessions([]);
    }
  }, [userId]);

  useEffect(() => {
    loadLocal();
  }, [loadLocal, refreshKey]);

  const loadServer = useCallback(async (pageNum) => {
    setServerErr('');
    try {
      const d = await fetchCabinJson(`/api/cabin/sessions?page=${pageNum}&size=${SERVER_PAGE_SIZE}`);
      const rows = d.sessions || d.rows || [];
      setServerData({
        rows,
        total: typeof d.total === 'number' ? d.total : rows.length,
        size: Number(d.size) || SERVER_PAGE_SIZE,
      });
    } catch (e) {
      setServerErr(e?.message || 'Không tải được lịch sử trừ credit từ máy chủ.');
    }
  }, []);

  useEffect(() => {
    if (tab === 'server') {
      loadServer(serverPage);
    }
  }, [tab, serverPage, refreshKey, loadServer]);

  function handleDownloadMd(session) {
    const md = buildSessionMarkdown(session);
    downloadTextFile(md, `${sessionFileBase(session)}.md`, 'text/markdown;charset=utf-8');
  }

  function handleDownloadTxt(session) {
    const txt = buildSessionText(session);
    downloadTextFile(txt, `${sessionFileBase(session)}.txt`, 'text/plain;charset=utf-8');
  }

  async function handleDeleteOne(session) {
    if (!confirm('Xoá bản ghi phiên dịch này khỏi trình duyệt?')) return;
    setBusy(true);
    setErr('');
    try {
      await deleteCabinSession(userId, session.id);
      setSessions((prev) => (prev || []).filter((s) => s.id !== session.id));
      if (expandedId === session.id) setExpandedId(null);
    } catch (e) {
      setErr(e?.message || 'Không xoá được bản ghi.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClearAll() {
    if (!sessions?.length) return;
    if (!confirm(`Xoá toàn bộ ${sessions.length} phiên Dịch Cabin đã lưu trên trình duyệt này?`)) return;
    setBusy(true);
    setErr('');
    try {
      await clearCabinSessions(userId);
      setSessions([]);
      setExpandedId(null);
      setLocalPage(1);
    } catch (e) {
      setErr(e?.message || 'Không xoá được lịch sử.');
    } finally {
      setBusy(false);
    }
  }

  const totalLocal = sessions?.length || 0;
  const localPages = Math.max(1, Math.ceil(totalLocal / LOCAL_PAGE_SIZE));
  const curLocalPage = Math.min(localPage, localPages);
  const localShown = (sessions || []).slice(
    (curLocalPage - 1) * LOCAL_PAGE_SIZE,
    curLocalPage * LOCAL_PAGE_SIZE
  );

  return (
    <section className="card overflow-hidden" aria-label="Lịch sử Dịch Cabin">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div>
          <h2 className="font-semibold text-ink">Lịch sử phiên dịch</h2>
          <p className="text-xs text-muted">
            Bản ghi lời nói chỉ lưu trong trình duyệt này (IndexedDB). Máy chủ không lưu lời nói của bạn.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-line bg-paper p-0.5 text-xs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'local'}
              onClick={() => setTab('local')}
              className={`min-h-9 rounded-md px-3 font-medium ${tab === 'local' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'}`}
            >
              Trên máy này ({totalLocal})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'server'}
              onClick={() => setTab('server')}
              className={`min-h-9 rounded-md px-3 font-medium ${tab === 'server' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'}`}
            >
              Đối soát phí
            </button>
          </div>

          {tab === 'local' && totalLocal > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              disabled={busy}
              className="min-h-9 rounded-lg border border-line bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              Xoá hết
            </button>
          )}
        </div>
      </div>

      {tab === 'local' && (
        <div>
          {err && <p className="m-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>}
          {sessions === null && <p className="p-5 text-sm text-muted">Đang đọc lịch sử đã lưu…</p>}
          {sessions?.length === 0 && (
            <p className="p-6 text-center text-sm text-muted">
              Chưa có phiên Dịch Cabin nào được lưu trên trình duyệt này. Kết thúc một phiên dịch thì bản ghi sẽ tự động lưu tại đây.
            </p>
          )}
          {localShown.length > 0 && (
            <ul className="divide-y divide-line" data-testid="cabin-history-list">
              {localShown.map((s) => {
                const isOpen = expandedId === s.id;
                const [reasonText, reasonCls] = endReasonInfo(s.end_reason);
                const pairCount = s.pairs?.length || 0;
                const targetName = s.target_lang_label || langLabel(s.target_lang, languages);
                return (
                  <li key={s.id} className="px-4 py-3.5 sm:px-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 sm:flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{targetName}</span>
                          <span className="badge whitespace-nowrap bg-paper text-muted">{sourceLabel(s.source)}</span>
                          <span className={`badge whitespace-nowrap ${reasonCls}`}>{reasonText}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                          <span>{dt(s.started_at)}</span>
                          <span className="tabular-nums">Thời lượng {formatDuration(s.seconds)}</span>
                          <span className="tabular-nums">{credit(s.charged_micro)} credit</span>
                          <span className="tabular-nums">{pairCount} đoạn</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : s.id)}
                          className="min-h-10 rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink hover:bg-paper"
                        >
                          {isOpen ? 'Thu gọn' : 'Xem lại'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadMd(s)}
                          data-testid="cabin-download-md"
                          className="min-h-10 rounded-lg border border-line bg-white px-3 text-xs font-medium text-accent-dark hover:bg-accent/5"
                        >
                          Tải .md
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadTxt(s)}
                          data-testid="cabin-download-txt"
                          className="min-h-10 rounded-lg border border-line bg-white px-3 text-xs font-medium text-accent-dark hover:bg-accent/5"
                        >
                          Tải .txt
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOne(s)}
                          disabled={busy}
                          className="min-h-10 rounded-lg px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          Xoá
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="mt-3 rounded-xl border border-line bg-paper/60 p-3 sm:p-4">
                        {pairCount === 0 ? (
                          <p className="text-xs text-muted">Phiên này không có đoạn lời thoại nào được ghi nhận.</p>
                        ) : (
                          <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1 text-sm">
                            {s.pairs.map((p, idx) => (
                              <div key={p.seg ?? idx} className="grid gap-2 rounded-lg bg-white p-2.5 sm:grid-cols-2">
                                <div className="text-muted">
                                  <span className="mr-1.5 text-xs font-semibold tabular-nums">#{idx + 1}</span>
                                  {p.source || '—'}
                                </div>
                                <div className="font-medium text-ink">{p.translated || '—'}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <Pager
            page={curLocalPage}
            size={LOCAL_PAGE_SIZE}
            total={totalLocal}
            onPage={setLocalPage}
            className="border-t border-line px-4 py-3 sm:px-5"
          />
        </div>
      )}

      {tab === 'server' && (
        <div>
          {serverErr && (
            <p className="m-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {serverErr}{' '}
              <button type="button" onClick={() => loadServer(serverPage)} className="font-medium underline">
                Thử lại
              </button>
            </p>
          )}
          {!serverData && !serverErr && <p className="p-5 text-sm text-muted">Đang tải danh sách phiên từ máy chủ…</p>}
          {serverData && serverData.rows.length === 0 && (
            <p className="p-6 text-center text-sm text-muted">Chưa có phiên nào được ghi nhận trên máy chủ.</p>
          )}
          {serverData && serverData.rows.length > 0 && (
            <ul className="divide-y divide-line sm:hidden" data-testid="cabin-server-cards">
              {serverData.rows.map((r) => {
                const [reasonText, reasonCls] = endReasonInfo(r.end_reason);
                return (
                  <li key={r.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{langLabel(r.target_lang, languages)}</span>
                          <span className="badge whitespace-nowrap bg-paper text-muted">{sourceLabel(r.source)}</span>
                        </div>
                        <div className="mt-1 text-xs text-muted tabular-nums">{dt(r.started_at)} · {formatDuration(r.seconds)}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-semibold tabular-nums text-ink">{credit(r.charged_micro)} credit</div>
                        <span className={`badge mt-1 whitespace-nowrap ${reasonCls}`}>{reasonText}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {serverData && serverData.rows.length > 0 && (
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead className="bg-paper text-left text-xs uppercase text-muted">
                  <tr>
                    <th className="px-4 py-2">Thời gian</th>
                    <th className="px-4 py-2">Ngôn ngữ · Nguồn</th>
                    <th className="px-4 py-2 text-right">Thời lượng</th>
                    <th className="px-4 py-2 text-right">Phí</th>
                    <th className="px-4 py-2">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {serverData.rows.map((r) => {
                    const [reasonText, reasonCls] = endReasonInfo(r.end_reason);
                    return (
                      <tr key={r.id} className="border-t border-line">
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted">{dt(r.started_at)}</td>
                        <td className="px-4 py-2.5">
                          <span className="whitespace-nowrap font-medium text-ink">{langLabel(r.target_lang, languages)}</span>
                          <span className="ml-2 whitespace-nowrap text-xs text-muted">{sourceLabel(r.source)}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{formatDuration(r.seconds)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{credit(r.charged_micro)} credit</td>
                        <td className="px-4 py-2.5"><span className={`badge ${reasonCls}`}>{reasonText}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pager
            page={serverPage}
            size={serverData?.size || SERVER_PAGE_SIZE}
            total={serverData?.total || 0}
            onPage={setServerPage}
            className="border-t border-line px-4 py-3 sm:px-5"
          />
        </div>
      )}
    </section>
  );
}
