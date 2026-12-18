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
const HARD = 150;          // dài hơn mức này thì chốt cả khi không có dấu câu
const MAX_AGE = 6000;      // phần chờ lâu hơn mức này (ms) thì chốt để bản dịch không trễ
const MAX_SEG = 240;       // một đoạn hiển thị không dài quá mức này
const DRAFT_MIN = 24;      // phần đang nói đủ dài mới dịch nháp
const DRAFT_STEP = 16;     // dài thêm chừng này mới dịch nháp lại
const DRAFT_GAP = 1500;    // ms giữa hai lượt dịch nháp
const PARALLEL = 3;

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
  return String(text ?? '').replace(/\s+/g, ' ').trim().replace(/^["“”']+|["“”']+$/g, '').slice(0, 600);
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
  let grows = 0;          // số lần bản tạm sau chứa trọn bản tạm trước: máy gửi chữ cộng dồn
  let since = null;       // lúc phần đang chờ bắt đầu có chữ
  let shown = '';
  let parts = false;      // bản cuối đang đến từng mẩu
  let closed = false, failures = 0;
  let active = 0, drafting = false, draftAt = -Infinity, draftSeg = 0, draftLen = 0;
  const queue = [];
  const inflight = new Map(); // seg → đoạn đang chờ model chữ trả lời
  const recent = [];      // vài đoạn vừa chốt, làm ngữ cảnh cho lượt dịch sau
  const controllers = new Set();
  const spent = { input: 0, output: 0 };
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

  function within(factor) {
    const paid = allowance();
    return spent.input <= paid.input * factor && spent.output <= paid.output * factor;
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

  function request(job, draft) {
    const controller = new AbortController();
    controllers.add(controller);
    return translate({ text: job.text, context: context(job.seg), draft, signal: controller.signal })
      .finally(() => controllers.delete(controller));
  }

  function settled() {
    if (active || queue.length || !idle) return;
    idle.resolve();
    idle = null;
  }

  function pump() {
    while (!closed && active < PARALLEL && queue.length) {
      const job = queue.shift();
      // Trần cứng chống lạm dụng (gửi âm thanh nhanh hơn thời gian thật): quá 3 lần phần đã trả thì thôi dịch.
      if (!within(3)) {
        note('text_budget');
        send({ type: S2C.TRANSLATED, seg: job.seg, text: FAILED_TEXT, final: true });
        continue;
      }
      active++;
      inflight.set(job.seg, job);
      request(job, false).then(safe(result => {
        spend(result);
        const text = tidy(result.text);
        if (!text) {
          // Model trả rỗng hoặc từ chối: không hiện (và không đọc) lời gốc như thể là bản dịch.
          note('text_empty');
          send({ type: S2C.TRANSLATED, seg: job.seg, text: FAILED_TEXT, final: true });
          return;
        }
        failures = 0;
        job.entry.translated = text;
        send({ type: S2C.TRANSLATED, seg: job.seg, text, final: true });
      }), safe(() => {
        send({ type: S2C.TRANSLATED, seg: job.seg, text: FAILED_TEXT, final: true });
        note('text_error');
        if (++failures >= 3) failed();
      })).finally(() => {
        inflight.delete(job.seg);
        active--;
        if (!closed) try { pump(); } catch { failed(); }
        settled();
      });
    }
  }

  function emit(text) {
    for (const part of pieces(text)) {
      const seg = pair++;
      const entry = { seg, source: part, translated: '' };
      recent.push(entry);
      if (recent.length > 6) recent.shift();
      send({ type: S2C.SOURCE, seg, text: part, final: true });
      queue.push({ seg, text: part, entry });
    }
    shown = '';
    pump();
  }

  // Dịch nháp phần đang nói để người xem không phải chờ hết câu. Chỉ chạy khi không còn đoạn đã chốt
  // nào chờ dịch và mới tiêu dưới nửa phần token đã trả.
  function draft(text) {
    const now = clock.now();
    if (drafting || active || queue.length || text.length < DRAFT_MIN || now - draftAt < DRAFT_GAP) return;
    if (draftSeg === pair && text.length - draftLen < DRAFT_STEP) return;
    if (!within(0.5)) return;
    const seg = pair;
    drafting = true;
    draftAt = now;
    draftSeg = seg;
    draftLen = text.length;
    request({ seg, text }, true).then(safe(result => {
      spend(result);
      const out = tidy(result.text);
      // Đoạn đã chốt trong lúc chờ: bản dịch chính thức đang tới, bỏ bản nháp.
      if (out && seg === pair) send({ type: S2C.TRANSLATED, seg, text: out, final: false });
    }), () => {}).finally(() => { drafting = false; });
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
      emit(text.slice(0, cut));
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
    if (text) emit(text);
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
    if (typeof text === 'string' && text.trim()) hyp = merge(text, !parts);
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
        for (const job of [...inflight.values(), ...queue]) {
          try { send({ type: S2C.TRANSLATED, seg: job.seg, text: FAILED_TEXT, final: true }); } catch { break; }
        }
      }
      close();
    });
  }

  return { receive, reset: boundary, flush: boundary, drain, close, usage: () => ({ ...spent }) };
}

module.exports = { subtitles, stable, pieces, FAILED_TEXT };
