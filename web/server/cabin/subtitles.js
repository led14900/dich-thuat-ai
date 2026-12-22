/**
 * Phụ đề trực tiếp cho âm thanh tab (video, cuộc họp nói liền mạch).
 *
 * Model chép lời gửi bản tạm liên tục (interim_input_transcription) và bản cuối mỗi khi người nói
 * ngắt nghỉ (input_transcription). Lời nói liền mạch hiếm khi có ngắt nghỉ, nên không chờ bản cuối:
 * phần đầu của bản tạm đã ổn định (hết câu, hết vế, hoặc đã quá dài, quá lâu) được chốt thành một
 * đoạn và gửi dịch ngay bằng model chữ; phần đuôi còn đổi thì chỉ hiện xem trước.
 *
 * Mỗi đoạn gốc và bản dịch của nó dùng chung số seg. Thứ tự hiển thị do seg quyết định, nên các
 * lượt dịch chạy song song được, không lượt nào chặn lượt sau.
 */
const { S2C, CABIN_UNTRANSLATED: FAILED_TEXT } = require('./protocol');

// Chữ viết không cách từ bằng dấu cách: Thái, Lào, Khmer, Hán, Kana.
const DENSE = '\\u0e00-\\u0eff\\u1780-\\u17ff\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef';
const DENSE_CHAR = new RegExp(`[${DENSE}]`, 'u');
const UNIT = new RegExp(`(?:[${DENSE}]|[^\\s${DENSE}]+)\\s*`, 'gu');
const SENTENCE_END = /[.!?。！？…]["'”’)\]]*$/u;
const CLAUSE_END = /[,;:،、，；：—–]["'”’)\]]*$/u;

const MIN_SENTENCE = 12;   // câu ngắn hơn thường là chữ viết tắt ("TP."), gộp vào câu sau
const SOFT = 90;           // dài hơn mức này thì chốt ở dấu phẩy gần nhất
const HARD = 130;          // dài hơn mức này thì chốt cả khi không có dấu câu
const MAX_AGE = 4500;      // phần chờ lâu hơn mức này (ms) thì chốt để bản dịch không trễ
const MAX_SEG = 240;       // một đoạn hiển thị không dài quá mức này
const DRAFT_MIN = 24;      // phần đang nói đủ dài mới dịch nháp
const DRAFT_STEP = 16;     // dài thêm chừng này mới dịch nháp lại
const DRAFT_GAP = 2500;    // ms giữa hai lượt dịch nháp
const PARALLEL = 3;         // số lượt gọi model chữ cùng lúc, tính cả lượt dịch nháp
const ALIGN_CELLS = 400000; // trần ô của bảng căn chỉnh (số từ đã chốt × số từ bản cuối)

function units(text) {
  const list = [];
  for (const m of text.matchAll(UNIT)) {
    list.push({ end: m.index + m[0].trimEnd().length, next: m.index + m[0].length });
  }
  return list;
}

function piece(text, list, i) {
  return text.slice(i ? list[i - 1].next : 0, list[i].end);
}

/** Vị trí ngay sau n đơn vị đầu (từ, hoặc ký tự với chữ không cách). */
function offsetAfter(text, n) {
  if (n <= 0) return text.length - text.trimStart().length;
  const list = units(text);
  return n >= list.length ? text.length : list[n - 1].next;
}

function words(text) {
  const list = units(text);
  return list.map((_, i) => piece(text, list, i).toLowerCase().replace(/[\p{P}\p{S}]+/gu, ''));
}

/**
 * Căn các từ đã chốt (done) với phần đầu bản chép lời cuối (next) theo nội dung (khoảng cách sửa từ).
 * Trả {cost, cuts}: cuts[i] là số từ của next ứng với i từ đầu của done; cuts.at(-1) là chỗ phần đã chốt
 * kết thúc trong next. Từ chèn thêm giữa hai đoạn thuộc về đoạn sau.
 */
function align(done, next) {
  const n = done.length, m = next.length, w = m + 1;
  const dp = new Int32Array((n + 1) * w);
  for (let j = 0; j <= m; j++) dp[j] = j;
  for (let i = 1; i <= n; i++) {
    dp[i * w] = i;
    for (let j = 1; j <= m; j++) {
      const diag = dp[(i - 1) * w + j - 1] + (done[i - 1] === next[j - 1] ? 0 : 1);
      dp[i * w + j] = Math.min(diag, dp[(i - 1) * w + j] + 1, dp[i * w + j - 1] + 1);
    }
  }
  // Phần còn lại của next là chữ mới: chọn chỗ kết thúc rẻ nhất, hoà thì lấy chỗ xa hơn (từ cuối bị sửa).
  let end = 0;
  for (let j = 1; j <= m; j++) if (dp[n * w + j] <= dp[n * w + end]) end = j;
  const cuts = new Array(n + 1).fill(0);
  const match = new Array(n).fill(-1); // vị trí trong next của từ giống hệt, -1 nếu bị bỏ hay bị thay
  let i = n, j = end;
  cuts[n] = end;
  while (i > 0) {
    const here = dp[i * w + j];
    const same = j > 0 && done[i - 1] === next[j - 1];
    if (j > 0 && here === dp[(i - 1) * w + j - 1] + (same ? 0 : 1)) {
      if (same) match[i - 1] = j - 1;
      i--; j--;
      cuts[i] = j;
    } else if (here === dp[(i - 1) * w + j] + 1) {
      i--;
      cuts[i] = j;
    } else j--;
  }
  return { cost: dp[n * w + end], cuts, match };
}

// Từ mà đổi đi thì đổi nghĩa: số và phủ định (vài ngôn ngữ hay dùng). Chữ đã chuẩn hoá như words().
const WEIGHTY = new Set([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty',
  'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'billion', 'percent',
  'không', 'một', 'hai', 'ba', 'bốn', 'tư', 'năm', 'sáu', 'bảy', 'tám', 'chín', 'mười', 'mươi', 'trăm', 'nghìn',
  'ngàn', 'triệu', 'tỷ', 'tỉ', 'phần',
  'not', 'no', 'never', 'none', 'nothing', 'nobody', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt',
  'werent', 'wont', 'cant', 'cannot', 'shouldnt', 'wouldnt', 'couldnt', 'havent', 'hasnt', 'hadnt',
  'chẳng', 'chả', 'chưa', 'đừng', 'chớ',
  'ne', 'pas', 'jamais', 'nicht', 'kein', 'keine', 'nie', 'nunca', 'nada', 'non', 'mai', 'нет', 'не', 'ни',
  'tidak', 'bukan', 'belum', 'ไม่', '不', '没', '沒', '别', '別', '无', '無', '未', '안', '못',
]);

/** Đoạn đã chốt khác bản cuối đến mức phải dịch lại: đổi số hoặc phủ định, hoặc đổi nhiều từ. */
function weighty(before, after) {
  const a = words(before).filter(Boolean), b = words(after).filter(Boolean);
  const { match } = align(a, b);
  // Từ bị bỏ hay bị thay của bản trước, và từ mới chèn hay thay vào của bản sau.
  const kept = new Set(match.filter(j => j >= 0));
  const changed = [...a.filter((_, i) => match[i] < 0), ...b.filter((_, j) => !kept.has(j))];
  if (!changed.length) return false;
  if (changed.length >= Math.max(3, Math.ceil(a.length / 3))) return true;
  return changed.some(word => /\p{N}/u.test(word) || WEIGHTY.has(word));
}

/**
 * Hai bản tạm có phải cùng một đoạn (bản sau sửa bản trước) hay không: so từng từ ở cùng vị trí,
 * bỏ qua hoa thường và dấu câu. Mẩu nối thêm là chữ mới nên không trùng phần đầu của bản trước.
 */
function alike(before, after) {
  const a = words(before), b = words(after);
  const n = Math.min(a.length, b.length);
  if (n < 2 && a.length !== 1) return false;
  let same = 0;
  for (let i = 0; i < n; i++) if (a[i] && a[i] === b[i]) same++;
  if (same >= Math.max(1, Math.ceil(n / 2))) return true;
  // Bản sau chèn thêm từ ở đầu nên lệch vị trí: dài gần bằng bản trước mà hầu hết từ đã có trong đó.
  if (n < 4 || b.length < a.length * 0.7) return false;
  const known = new Set(a);
  return b.slice(0, a.length).filter(w => known.has(w)).length >= a.length * 0.7;
}

/**
 * Số ký tự đầu của phần đang chờ đã đủ ổn định để chốt, 0 nếu chưa.
 * Vài từ cuối luôn được giữ lại: máy chép lời còn sửa chúng khi nghe thêm.
 */
function stable(text, age) {
  const list = units(text);
  const dense = DENSE_CHAR.test(text);
  const scale = dense ? 0.4 : 1;
  const limit = list.length - (dense ? 4 : 2);
  if (limit <= 0) return 0;
  let sentence = 0, clause = 0;
  for (let i = 0; i < limit; i++) {
    const p = piece(text, list, i);
    if (SENTENCE_END.test(p)) sentence = list[i].next;
    else if (CLAUSE_END.test(p)) clause = list[i].next;
  }
  if (sentence >= MIN_SENTENCE * scale) return sentence;
  if (text.length >= SOFT * scale && clause >= 24 * scale) return clause;
  if (text.length >= HARD * scale || (age >= MAX_AGE && text.length >= 40 * scale)) return list[limit - 1].next;
  return 0;
}

/** Cắt một phần đã chốt quá dài thành các đoạn vừa đọc, ưu tiên cắt ở cuối câu rồi cuối vế. */
function pieces(text) {
  const out = [];
  let rest = text.trim();
  while (rest.length > MAX_SEG) {
    const list = units(rest);
    let sentence = 0, clause = 0, word = 0;
    for (let i = 0; i < list.length && list[i].end <= MAX_SEG; i++) {
      const p = piece(rest, list, i);
      if (SENTENCE_END.test(p)) sentence = list[i].next;
      else if (CLAUSE_END.test(p)) clause = list[i].next;
      word = list[i].next;
    }
    const cut = sentence || clause || word || MAX_SEG;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function tidy(text) {
  let t = String(text ?? '').replace(/\s+/g, ' ').trim();
  // Chỉ bỏ cặp nháy bọc cả câu; nháy của phần trích trong câu (nói "xin chào") giữ nguyên.
  const m = t.match(/^(["“'])([^"“”]*)(["”'])$/);
  if (m && (m[1] === '“' ? '”' : m[1]) === m[3]) t = m[2].trim();
  return t.slice(0, 600);
}

/**
 * @param send       gửi khung cho trình duyệt (có thể ném lỗi khi nghẽn)
 * @param translate  ({text, context, draft, signal}) => Promise<{text, input, output}>
 * @param allowance  () => {input, output}: số token chữ đã được trả tiền tính tới lúc này
 * @param failed     gọi khi phải dừng phiên (dịch lỗi liên tiếp, hoặc không gửi được cho trình duyệt)
 * @param warn       (code) => void: ghi log một lần cho mỗi mã
 */
function subtitles(send, { translate, clock, allowance, failed, warn = () => {} }) {
  let pair = 1;           // seg của đoạn đang nói (chưa chốt)
  let hyp = '';           // bản tạm hiện tại của đoạn mà máy chép lời đang nghe
  let done = 0;           // số đơn vị đầu của hyp đã chốt
  let held = [];          // các đoạn đã chốt từ hyp (chưa tới chỗ ngắt nghỉ): căn lại khi có bản cuối
  let grows = 0;          // số lần bản tạm sau chứa trọn bản tạm trước: máy gửi chữ cộng dồn
  let since = null;       // lúc phần đang chờ bắt đầu có chữ
  let shown = '';
  let parts = false;      // bản cuối đang đến từng mẩu
  let closed = false, failures = 0;
  let active = 0, draftAt = -Infinity, draftSeg = 0, draftLen = 0;
  let drafting = null;    // lượt dịch nháp đang chạy: {seg, text, controller, promise, job}
  const queue = [];
  const inflight = new Set(); // các lượt dịch chính đang chờ model chữ trả lời
  const recent = [];      // vài đoạn vừa chốt, làm ngữ cảnh cho lượt dịch sau
  const controllers = new Set();
  const spent = { input: 0, output: 0 };
  const reserved = { input: 0, output: 0 }; // ước lượng token của các lượt đang chạy, chưa biết số thật
  const warned = new Set();
  let idle = null;

  function safe(fn) {
    return (...args) => {
      if (closed) return;
      try { return fn(...args); } catch { failed(); }
    };
  }

  function note(code) {
    if (warned.has(code)) return;
    warned.add(code);
    warn(code);
  }

  // Tính cả các lượt đang chạy: không mở thêm lượt khi phần đã tiêu cộng phần sắp tiêu đã vượt mức.
  function within(factor) {
    const paid = allowance();
    return spent.input + reserved.input <= paid.input * factor && spent.output + reserved.output <= paid.output * factor;
  }

  function spend(usage) {
    spent.input += usage?.input || 0;
    spent.output += usage?.output || 0;
  }

  function pending() {
    return hyp.slice(offsetAfter(hyp, done)).trim();
  }

  function context(seg) {
    return recent.filter(r => r.seg < seg).slice(-3).map(r => ({ source: r.source, translated: r.translated }));
  }

  function untranslated(job) {
    // Đoạn đã sửa sau khi gửi lượt này: lượt mới của đoạn sẽ báo kết quả.
    if (job.ver !== job.entry.ver) return;
    send({ type: S2C.TRANSLATED, seg: job.seg, text: FAILED_TEXT, final: true });
  }

  function request(job, draft, controller = new AbortController()) {
    const ctx = context(job.seg);
    // Ước lượng như translator khi thiếu usage: ~3 ký tự một token; chỉ dẫn hệ thống khoảng 700 ký tự.
    const extra = Math.min(740, ctx.reduce((n, c) => n + c.source.length + (c.translated || '').length, 0));
    const guess = { input: Math.ceil((700 + extra + job.text.length) / 3), output: Math.ceil(job.text.length / 2) + 16 };
    reserved.input += guess.input;
    reserved.output += guess.output;
    controllers.add(controller);
    return translate({ text: job.text, context: ctx, draft, signal: controller.signal })
      .finally(() => {
        controllers.delete(controller);
        reserved.input -= guess.input;
        reserved.output -= guess.output;
      });
  }

  function settled() {
    if (active || queue.length || !idle) return;
    idle.resolve();
    idle = null;
  }

  function deliver(job, result) {
    spend(result);
    if (job.ver !== job.entry.ver) return;
    const text = tidy(result.text);
    if (!text) {
      // Model trả rỗng hoặc từ chối: không hiện (và không đọc) lời gốc như thể là bản dịch.
      note('text_empty');
      untranslated(job);
      return;
    }
    failures = 0;
    job.entry.translated = text;
    send({ type: S2C.TRANSLATED, seg: job.seg, text, final: true });
  }

  /** Theo dõi một lượt dịch chính (gọi mới, hoặc bản nháp được dùng lại). */
  function track(job, promise) {
    active++;
    inflight.add(job);
    promise.then(safe(result => deliver(job, result)), safe(() => {
      if (job.ver !== job.entry.ver) return;
      untranslated(job);
      note('text_error');
      if (++failures >= 3) failed();
    })).finally(() => {
      inflight.delete(job);
      active--;
      if (!closed) try { pump(); } catch { failed(); }
      settled();
    });
  }

  function pump() {
    // Lượt dịch nháp đang chạy cũng chiếm một chỗ.
    while (!closed && active + (drafting ? 1 : 0) < PARALLEL && queue.length) {
      const job = queue.shift();
      // Trần cứng chống lạm dụng (gửi âm thanh nhanh hơn thời gian thật): quá 3 lần phần đã trả thì thôi dịch.
      if (!within(3)) {
        note('text_budget');
        untranslated(job);
        continue;
      }
      track(job, request(job, false));
    }
  }

  function dropDraft() {
    const d = drafting;
    drafting = null;
    d.controller.abort();
  }

  // Bản nháp dịch đúng chữ vừa chốt: dùng luôn làm bản dịch chính, không gọi model lần nữa.
  function adopt(job) {
    const d = drafting;
    if (!d || d.seg !== job.seg || d.text !== job.text) return false;
    d.job = job;
    drafting = null;
    track(job, d.promise);
    return true;
  }

  /** Chốt chữ thành một hay nhiều đoạn, trả về các đoạn vừa tạo. */
  function emit(text) {
    const made = [];
    for (const part of pieces(text)) {
      const seg = pair++;
      const entry = { seg, source: part, translated: '', ver: 0, rev: 0 };
      recent.push(entry);
      if (recent.length > 6) recent.shift();
      made.push(entry);
      send({ type: S2C.SOURCE, seg, text: part, final: true });
      const job = { seg, text: part, entry, ver: 0 };
      if (!adopt(job)) queue.push(job);
    }
    // Bản nháp của đoạn vừa chốt mà chữ đã khác: bỏ ngay, nhường chỗ cho lượt dịch chính.
    if (drafting && drafting.seg < pair) dropDraft();
    shown = '';
    pump();
    return made;
  }

  /**
   * Bản cuối sửa chữ của một đoạn đã chốt: gửi lại câu gốc cùng seg. Sửa đáng kể (số, phủ định, nhiều từ)
   * thì dịch lại đoạn đó; bản dịch cũ đang chờ (nếu có) bị bỏ.
   */
  function revise(entry, text) {
    const before = entry.source;
    entry.source = text;
    send({ type: S2C.SOURCE, seg: entry.seg, text, final: true, rev: ++entry.rev });
    if (!weighty(before, text)) return;
    entry.ver++;
    entry.translated = '';
    const queued = queue.find(job => job.entry === entry);
    if (queued) {
      queued.text = text;
      queued.ver = entry.ver;
    } else {
      queue.unshift({ seg: entry.seg, text, entry, ver: entry.ver });
    }
  }

  /**
   * Căn phần đã chốt với bản chép lời cuối theo nội dung: bản cuối thêm, bớt hay đổi từ thì phần còn lại
   * vẫn bắt đầu đúng chỗ (không lặp, không mất chữ), và các đoạn đã chốt được sửa theo bản cuối.
   */
  function realign() {
    if (!held.length) return;
    const list = units(hyp);
    const next = words(hyp);
    const sizes = held.map(entry => words(entry.source));
    const flat = sizes.flat();
    // Quá dài hoặc khác hẳn: giữ cách đếm số từ như trước.
    if (!flat.length || flat.length * next.length > ALIGN_CELLS) return;
    const { cost, cuts } = align(flat, next);
    if (cost > Math.max(2, Math.ceil(flat.length / 2))) return;
    done = cuts[flat.length];
    let start = 0, count = 0;
    held.forEach((entry, k) => {
      count += sizes[k].length;
      const end = k === held.length - 1 ? done : Math.max(start, cuts[count]);
      const text = end > start ? hyp.slice(start ? list[start - 1].next : 0, list[end - 1].end).trim() : '';
      start = end;
      if (text && text !== entry.source) revise(entry, text);
    });
  }

  // Dịch nháp phần đang nói để người xem không phải chờ hết câu. Chỉ chạy khi không còn đoạn đã chốt
  // nào chờ dịch và mới tiêu dưới nửa phần token đã trả.
  function draft(text) {
    const now = clock.now();
    if (drafting || active || queue.length || text.length < DRAFT_MIN || now - draftAt < DRAFT_GAP) return;
    if (draftSeg === pair && text.length - draftLen < DRAFT_STEP) return;
    if (!within(0.5)) return;
    const seg = pair;
    draftAt = now;
    draftSeg = seg;
    draftLen = text.length;
    const d = { seg, text, controller: new AbortController(), job: null };
    d.promise = request({ seg, text }, true, d.controller);
    drafting = d;
    d.promise.then(safe(result => {
      if (d.job) return; // đã thành bản dịch chính, track() lo phần còn lại
      spend(result);
      const out = tidy(result.text);
      // Đoạn đã chốt trong lúc chờ: bản dịch chính thức đang tới, bỏ bản nháp.
      if (out && seg === pair) send({ type: S2C.TRANSLATED, seg, text: out, final: false });
    }), () => {}).finally(() => {
      if (drafting !== d) return;
      drafting = null;
      if (!closed) try { pump(); } catch { failed(); }
    });
  }

  function advance(now) {
    for (;;) {
      const start = offsetAfter(hyp, done);
      const rest = hyp.slice(start);
      const text = rest.trim();
      if (!text) { since = null; break; }
      since ??= now;
      const cut = stable(text, now - since);
      if (!cut) break;
      const lead = rest.length - rest.trimStart().length;
      done = units(hyp.slice(0, start + lead + cut)).length;
      since = now;
      held.push(...emit(text.slice(0, cut)));
    }
    const text = pending();
    if (text && text !== shown) {
      shown = text;
      send({ type: S2C.SOURCE, seg: pair, text, final: false });
      draft(text);
    }
  }

  /** Chốt toàn bộ phần đang chờ: người nói ngắt nghỉ, nối lại kết nối, hoặc hết phiên. */
  function boundary() {
    const text = pending();
    hyp = '';
    done = 0;
    since = null;
    held = [];
    if (text) emit(text);
    else pump();
  }

  // Bản tạm có thể là cả đoạn tính tới lúc này (thay bản trước, đôi khi sửa lại chữ đã nghe) hoặc
  // chỉ là mẩu nối thêm. Nhận ra kiểu cộng dồn khi bản sau chứa trọn bản trước.
  function merge(text, whole) {
    if (!hyp) return text;
    // Cả đoạn thì không mở đầu bằng dấu cách; mẩu nối thêm thì thường có.
    if (/^\s/.test(text)) return hyp + text;
    if (text.startsWith(hyp)) {
      if (hyp.length >= 4 && text.length > hyp.length) grows++;
      return text;
    }
    if (grows >= 2 || alike(hyp, text)) return text;
    if (whole && text.length >= hyp.length * 0.6) return text;
    return hyp + text;
  }

  function interim({ text } = {}) {
    if (typeof text !== 'string' || !text.trim()) return;
    hyp = merge(text, false);
    advance(clock.now());
  }

  function final({ text, finished } = {}) {
    // finished = false: bản cuối đến từng mẩu, chưa phải chỗ ngắt nghỉ; các mẩu sau nối vào mẩu trước.
    if (typeof text === 'string' && text.trim()) {
      hyp = merge(text, !parts);
      realign();
    }
    parts = finished === false;
    if (parts) advance(clock.now());
    else boundary();
  }

  function receive(m) {
    switch (m.type) {
      case 'interim_input_transcription': return interim(m.transcription);
      case 'input_transcription': return final(m.transcription);
    }
  }

  function close() {
    closed = true;
    queue.length = 0;
    for (const controller of controllers) controller.abort();
    idle?.resolve();
    idle = null;
  }

  /**
   * Người dùng bấm dừng: chờ các đoạn đã chốt dịch xong (tối đa ms) rồi mới đóng.
   * Trả null nếu không còn gì chờ.
   */
  function drain(ms) {
    if (drafting && !closed) dropDraft();
    if (closed || (!active && !queue.length)) {
      close();
      return null;
    }
    const waiting = new Promise(resolve => { idle = { resolve }; });
    const timer = clock.setTimeout(() => idle?.resolve(), ms);
    return waiting.then(() => {
      clock.clearTimeout(timer);
      // Hết hạn chờ: báo rõ các đoạn chưa kịp dịch thay vì để trống.
      if (!closed) {
        for (const job of [...inflight, ...queue]) {
          try { untranslated(job); } catch { break; }
        }
      }
      close();
    });
  }

  return { receive, reset: boundary, flush: boundary, drain, close, usage: () => ({ ...spent }) };
}

module.exports = { subtitles, stable, pieces, align, weighty, FAILED_TEXT };
