import { handler, requireAdmin, json } from '@/server/session';
import { getDb } from '@/server/db';
import { pageArgs } from '@/server/paging';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req) => {
  await requireAdmin();
  const { page, size, offset } = pageArgs(req, { size: 50 });
  const raw = (new URL(req.url).searchParams.get('q') || '').trim().toLowerCase();
  // Thoát ký tự đại diện của LIKE: email Gmail hay có "_", gõ "%" không được khớp cả bảng.
  const q = `%${raw.replace(/[\\%_]/g, '\\$&')}%`;
  // Không tìm kiếm thì bỏ điều kiện LIKE: phân trang thẳng theo khoá chính users.id.
  const where = raw ? "WHERE lower(u.email) LIKE :q ESCAPE '\\' OR lower(COALESCE(u.name, '')) LIKE :q ESCAPE '\\'" : '';
  const db = getDb();
  // Tổng đã tiêu lấy từ jobs.cost_micro (chargeUnit cộng đúng số trừ trong sổ cái vào đây): mỗi tài liệu một dòng,
  // thay vì cộng sổ cái (mỗi trang một dòng). Gộp một lần cho cả trang user (index jobs_user), không chạy
  // subquery riêng cho từng user.
  const users = db.prepare(
    `WITH page AS (SELECT u.* FROM users u ${where} ORDER BY u.id DESC LIMIT :size OFFSET :offset),
          agg AS (SELECT user_id, COALESCE(SUM(cost_micro), 0) AS spent_micro, COUNT(*) AS jobs
                  FROM jobs WHERE user_id IN (SELECT id FROM page) GROUP BY user_id)
     SELECT p.id, p.email, p.name, p.balance_micro, p.is_blocked, p.created_at, p.last_login_at,
       COALESCE(a.spent_micro, 0) AS spent_micro, COALESCE(a.jobs, 0) AS jobs
     FROM page p LEFT JOIN agg a ON a.user_id = p.id ORDER BY p.id DESC`
  ).all(raw ? { q, size, offset } : { size, offset });
  const { matched } = db.prepare(`SELECT COUNT(*) AS matched FROM users u ${where}`).get(raw ? { q } : {});
  const totals = db.prepare(
    `SELECT COUNT(*) AS users, COALESCE(SUM(balance_micro), 0) AS balance_micro,
       (SELECT COALESCE(SUM(cost_micro), 0) FROM jobs) AS spent_micro
     FROM users`
  ).get();
  return json({ users, totals, total: matched, page, size });
});
