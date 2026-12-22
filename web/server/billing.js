/**
 * billing.js — credit, sổ cái, đơn giá model.
 *
 * Nguyên tắc: tiền trừ = token thật × giá thật (hệ số lãi = 1).
 *   cost_micro = ceil(input_tokens × giá_vào_per_M + output_tokens × giá_ra_per_M)
 * vì giá tính theo USD / 1.000.000 token và 1 USD = 1.000.000 micro, hai
 * thừa số triệu triệt tiêu nhau.
 *
 * Giá được CHỐT vào job lúc tạo, admin đổi giá giữa chừng không ảnh hưởng job đang chạy.
 */
const { getDb, tx, getSetting, MICRO } = require('./db');

function costMicro(inputTokens, outputTokens, inPricePerM, outPricePerM) {
  const raw = (inputTokens || 0) * inPricePerM + (outputTokens || 0) * outPricePerM;
  // Giá là số thực: 100 × 0,07 = 7,000000000000001 thì Math.ceil ra 8. Cắt sai số dấu phẩy động
  // (giữ 12 chữ số có nghĩa) trước khi làm tròn lên để không thu thừa 1 micro mỗi trang.
  return Math.ceil(Number(raw.toPrecision(12)));
}

const toCredit = (micro) => micro / MICRO;
const fromCredit = (credit) => Math.round(Number(credit) * MICRO);

function adminEmails() {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

function isAdminEmail(email) {
  return !!email && adminEmails().includes(email.toLowerCase());
}

/** Ghi một dòng sổ cái và cập nhật số dư. Phải gọi bên trong tx(). */
function _applyLedger(d, { userId, kind, amountMicro, jobId = null, note = null, ref = null, createdBy = null, allowNegative = false }) {
  const user = d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId);
  if (!user) throw new Error('Không tìm thấy người dùng');
  const after = user.balance_micro + amountMicro;
  // Số không an toàn (1e10 credit, NaN…) làm sai lệch số dư mà không báo lỗi.
  if (!Number.isSafeInteger(amountMicro) || !Number.isSafeInteger(after)) throw new Error('Số tiền không hợp lệ');
  // Chỉ chặn khoản TRỪ làm số dư âm. Khoản cộng cho tài khoản đang âm (trả dần dư nợ) luôn hợp lệ.
  if (amountMicro < 0 && after < 0 && !allowNegative) {
    throw new Error('Số dư không đủ');
  }
  d.prepare('UPDATE users SET balance_micro = ? WHERE id = ?').run(after, userId);
  d.prepare(
    `INSERT INTO ledger(user_id, kind, amount_micro, balance_after_micro, job_id, note, ref, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, kind, amountMicro, after, jobId, note, ref, createdBy);
  return after;
}

/**
 * Gọi mỗi lần đăng nhập Google. Lần đầu tạo user và tặng credit dùng thử
 * (ref duy nhất theo email nên không bao giờ tặng hai lần).
 */
function upsertUserOnLogin({ email, name, image }) {
  email = String(email).toLowerCase();
  return tx((d) => {
    let user = d.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      d.prepare('INSERT INTO users(email, name, image, last_login_at) VALUES (?, ?, ?, datetime(\'now\'))')
        .run(email, name || null, image || null);
      user = d.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const bonus = Number(getSetting('signup_bonus_micro')) || 0;
      if (bonus > 0) {
        _applyLedger(d, {
          userId: user.id, kind: 'signup_bonus', amountMicro: bonus,
          note: 'Tặng credit dùng thử khi đăng ký', ref: `signup:${email}`,
        });
      }
    } else {
      d.prepare('UPDATE users SET name = COALESCE(?, name), image = COALESCE(?, image), last_login_at = datetime(\'now\') WHERE id = ?')
        .run(name || null, image || null, user.id);
    }
    return d.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  });
}

function getUserByEmail(email) {
  return getDb().prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').toLowerCase());
}

/** Admin cộng (+) hoặc trừ (−) credit. */
function adminAdjust(userId, amountMicro, note, adminEmail, opId = null) {
  if (!Number.isSafeInteger(amountMicro) || amountMicro === 0) throw new Error('Số credit không hợp lệ');
  // opId: mã thao tác do trình duyệt tạo. Mất mạng rồi bấm lại cùng thao tác thì không cộng/trừ lần hai.
  // Mã sai định dạng thì từ chối (bỏ qua mã sẽ khiến bấm lại bị cộng/trừ hai lần).
  if (opId && !/^[\w-]{8,64}$/.test(opId)) throw new Error('Mã thao tác không hợp lệ');
  const ref = opId ? `admin:${opId}` : null;
  return tx((d) => {
    if (ref) {
      const prev = d.prepare('SELECT user_id, amount_micro, balance_after_micro FROM ledger WHERE ref = ?').get(ref);
      if (prev) {
        if (prev.user_id !== userId || prev.amount_micro !== amountMicro) throw new Error('Mã thao tác đã dùng cho điều chỉnh khác');
        // Gửi lại thao tác đã ghi: trả số dư hiện tại (có thể đã có giao dịch khác xen giữa), không phải số dư lúc đó.
        return d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId).balance_micro;
      }
    }
    return _applyLedger(d, { userId, kind: 'admin_adjust', amountMicro, note: note || null, ref, createdBy: adminEmail });
  });
}

/**
 * Cộng credit kèm mã tham chiếu duy nhất (gọi lặp cùng ref không cộng trùng). Trả về false nếu đã xử lý.
 * Webhook SePay không dùng hàm này (payments.js ghi sổ cái trong transaction riêng của nó).
 */
function topup(userId, amountMicro, ref, note) {
  // Chỉ khoản cộng: số âm truyền nhầm vào đây sẽ thành trừ tiền khách.
  if (!Number.isSafeInteger(amountMicro) || amountMicro <= 0) throw new Error('Số credit nạp không hợp lệ');
  try {
    tx(d => _applyLedger(d, { userId, kind: 'topup', amountMicro, ref, note }));
    return true;
  } catch (err) {
    if (/UNIQUE/.test(err.message)) return false;
    throw err;
  }
}

/**
 * Trừ tiền cho một đơn vị (trang / đoạn) vừa dịch xong, cùng lúc lưu kết quả.
 * Token đã tiêu thì phải trả, nên cho phép số dư âm nhẹ ở đơn vị cuối cùng;
 * worker sẽ dừng job trước đơn vị kế tiếp khi số dư ≤ 0.
 */
function chargeUnit(jobId, idx, usage, result) {
  return tx((d) => {
    const job = d.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
    const cost = costMicro(usage.inputTokens, usage.outputTokens, job.input_price_per_m, job.output_price_per_m);
    // Chỉ quyết toán đơn vị đang chạy: gọi lặp (lỗi sau khi đã ghi, worker chạy lại...) không trừ tiền hai lần.
    const upd = d.prepare(
      `UPDATE job_units SET status = ?, markdown = ?, sections_json = ?, input_tokens = ?, output_tokens = ?,
         cost_micro = ?, error = ?, live_text = NULL, live_stage = NULL
       WHERE job_id = ? AND idx = ? AND status = 'running'`
    ).run(result.error ? 'failed' : 'done', result.markdown || null,
      result.sections ? JSON.stringify(result.sections) : null,
      usage.inputTokens || 0, usage.outputTokens || 0, cost, result.error || null, jobId, idx);
    if (Number(upd.changes) !== 1) {
      return { cost: 0, balance: d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(job.user_id).balance_micro, skipped: true };
    }
    d.prepare(
      `UPDATE jobs SET units_done = units_done + 1, input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
         cost_micro = cost_micro + ? WHERE id = ?`
    ).run(usage.inputTokens || 0, usage.outputTokens || 0, cost, jobId);
    let balance = d.prepare('SELECT balance_micro FROM users WHERE id = ?').get(job.user_id).balance_micro;
    if (cost > 0) {
      balance = _applyLedger(d, {
        userId: job.user_id, kind: 'charge', amountMicro: -cost, jobId, allowNegative: true,
        note: `Job #${jobId}, phần ${idx + 1}: ${usage.inputTokens || 0} token vào, ${usage.outputTokens || 0} token ra${usage.estimated ? ' (ước tính, proxy không trả usage)' : ''}`,
      });
    }
    return { cost, balance };
  });
}

// ── Models ────────────────────────────────────────────────────────────────

function listModels({ enabledOnly = false } = {}) {
  const sql = `SELECT * FROM models ${enabledOnly ? 'WHERE enabled = 1' : ''} ORDER BY sort_order, id`;
  return getDb().prepare(sql).all();
}

function getModel(id) {
  return getDb().prepare('SELECT * FROM models WHERE id = ?').get(id);
}

/** Cờ bật/tắt: chỉ nhận boolean, 0/1 hoặc chuỗi '0'/'1'/'true'/'false' (không ép theo truthiness: '0' không thành bật). */
function flag(v, name) {
  if (v == null || v === false || v === 0 || v === '0' || v === 'false') return 0;
  if (v === true || v === 1 || v === '1' || v === 'true') return 1;
  throw new Error(`Giá trị ${name} không hợp lệ`);
}

function saveModel(m) {
  const vision = flag(m.vision, 'vision');
  const enabled = flag(m.enabled, 'enabled');
  const inP = Number(m.input_price_per_m);
  const outP = Number(m.output_price_per_m);
  if (!/^[a-z0-9]+\/[\w.\-:()]+$/i.test(m.id || '')) throw new Error('Model ID phải có tiền tố, VD google/gemini-3.8-flash');
  if (!Number.isFinite(inP) || !Number.isFinite(outP) || inP < 0 || outP < 0) throw new Error('Giá không hợp lệ');
  // Bật model giá 0 = cho dịch miễn phí bằng tiền của bạn. Chặn để tránh nhầm.
  if (enabled && (inP <= 0 || outP <= 0)) throw new Error(`Nhập giá vào/ra lớn hơn 0 trước khi bật ${m.id}`);
  getDb().prepare(
    `INSERT INTO models(id, label, description, input_price_per_m, output_price_per_m, vision, enabled, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET label = excluded.label, description = excluded.description,
       input_price_per_m = excluded.input_price_per_m, output_price_per_m = excluded.output_price_per_m,
       vision = excluded.vision, enabled = excluded.enabled, sort_order = excluded.sort_order`
  ).run(m.id, m.label || m.id, m.description || null, inP, outP, vision, enabled, sortOrderOf(m.sort_order));
  // Admin thêm lại model đã xoá: bỏ khỏi danh sách "đã xoá" để bảng giá mới được cập nhật nó như thường.
  forgetDeleted(m.id);
}

/** Thứ tự hiển thị: 0 là hợp lệ (đưa lên đầu); trống / không phải số thì mặc định 100. */
function sortOrderOf(v) {
  if (v === '' || v == null) return 100;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 100;
}

/**
 * Phần số dư đang giữ chỗ cho các việc chờ và đang chạy của một tài khoản (tài liệu và video): ước tính lúc tạo
 * trừ phần đã trừ tiền. Kiểm tra khi tạo việc mới và khi mở phiên Cabin, để nhiều việc không cùng dựa vào một số dư.
 * Phiên Cabin không cần giữ chỗ: mỗi phút đã trả trước vào sổ cái.
 */
function reservedMicro(d, userId, exceptJobId = 0) {
  return Number(d.prepare(
    `SELECT COALESCE(SUM(MAX(0, estimate_micro - cost_micro)), 0) AS n FROM jobs
     WHERE user_id = ? AND id <> ? AND status IN ('queued', 'running')`
  ).get(userId, exceptJobId).n);
}

function deletedModelIds(d) {
  try { return JSON.parse(d.prepare("SELECT value FROM settings WHERE key = 'models_deleted'").get()?.value || '[]'); } catch { return []; }
}

function forgetDeleted(id) {
  tx((d) => {
    const list = deletedModelIds(d);
    if (!list.includes(id)) return;
    d.prepare("UPDATE settings SET value = ? WHERE key = 'models_deleted'").run(JSON.stringify(list.filter(x => x !== id)));
  });
}

function deleteModel(id) {
  if (!id) throw new Error('Thiếu Model ID');
  tx((d) => {
    d.prepare('DELETE FROM models WHERE id = ?').run(id);
    // Ghi lại để db.applyModelCatalog không tạo lại model này khi nâng phiên bản bảng giá.
    const list = deletedModelIds(d);
    if (!list.includes(id)) list.push(id);
    d.prepare("INSERT INTO settings(key, value) VALUES ('models_deleted', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(list));
  });
}

// ── Ước tính chi phí trước khi dịch ───────────────────────────────────────
//
// Chỉ để hiển thị. Tiền thật trừ theo usage API trả về sau mỗi trang.
// Mỗi trang PDF/ảnh = 2 lượt gọi: đọc ảnh → Markdown, rồi dịch Markdown.
// Số liệu dưới là mức trung bình một trang A4 chữ dày, đã gồm token suy nghĩ ở mức thấp.
const EST = {
  page: { input: 1800 + 1400, output: 1200 + 1600 },
  // Văn bản: ~4 ký tự / token với tiếng Anh, tiếng Việt tốn hơn. Lấy 3 cho an toàn.
  charsPerToken: 3,
  // Song ngữ so với chỉ bản dịch: model chỉ trả bản dịch kèm số khối, không chép lại bản gốc. Đo 12/2026 trên
  // 5 loại trang × 2 model (Gemini, GPT): PDF/ảnh gấp 0,98–1,23 lần, riêng lượt dịch gấp 0,95–1,4 lần.
  bilingual: { page: 1.15, text: 1.25 },
};

function estimateMicro({ kind, units, chars, bilingual, model }) {
  let inTok, outTok;
  if (kind === 'pdf' || kind === 'image') {
    inTok = EST.page.input * units;
    outTok = EST.page.output * units * (bilingual ? EST.bilingual.page : 1);
  } else {
    const t = Math.ceil((chars || 0) / EST.charsPerToken);
    inTok = t + 400 * units;
    outTok = t * (bilingual ? EST.bilingual.text : 1) * 1.1 + 300 * units;
  }
  return costMicro(inTok, outTok, model.input_price_per_m, model.output_price_per_m);
}

/** Model rẻ nhất (theo ước tính 1 trang PDF song ngữ) trong các model đang bật, dùng cho banner khuyến mại. */
function cheapestModelPromo() {
  let best = null;
  for (const m of listModels({ enabledOnly: true })) {
    if (!m.vision) continue; // model không đọc được ảnh thì không dịch được PDF
    const micro = estimateMicro({ kind: 'pdf', units: 1, bilingual: true, model: m });
    if (micro > 0 && (!best || micro < best.pageMicro)) best = { modelLabel: m.label, pageMicro: micro };
  }
  return best || { modelLabel: null, pageMicro: 0 };
}

module.exports = { cheapestModelPromo, _applyLedger,
  costMicro, toCredit, fromCredit, isAdminEmail, adminEmails,
  upsertUserOnLogin, getUserByEmail, adminAdjust, topup, chargeUnit,
  listModels, getModel, saveModel, deleteModel, deletedModelIds, estimateMicro, reservedMicro,
};
