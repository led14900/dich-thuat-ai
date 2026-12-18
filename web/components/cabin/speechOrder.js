/**
 * Đọc bản dịch phụ đề đúng thứ tự đoạn (seg). Các đoạn dịch song song nên có thể về lệch thứ tự:
 * giữ đoạn về sớm lại cho tới khi đoạn trước nó về. Đoạn trước chờ quá `wait` ms thì bỏ qua đoạn đó,
 * và khi nó về muộn cũng không đọc nữa: không bao giờ đọc ngược thứ tự.
 *
 * Thuần JS, không phụ thuộc trình duyệt (test bằng node --test).
 *
 * @param speak   (text) => void
 * @param wait    ms chờ một đoạn còn thiếu trước khi bỏ qua nó
 * @param timers  {setTimeout, clearTimeout} (thay được khi test)
 */
export function createSpeechOrder({ speak, wait = 3000, timers = globalThis } = {}) {
  let next = null;          // seg kế tiếp cần đọc; null khi chưa biết đoạn đầu
  const ready = new Map();  // seg → chữ cần đọc, hoặc null nếu đoạn không có gì để đọc (chưa dịch được)
  let timer = null;

  function stopTimer() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  }

  function flush() {
    while (next !== null && ready.has(next)) {
      const text = ready.get(next);
      ready.delete(next);
      next++;
      if (text) speak(text);
    }
    stopTimer();
    // Còn đoạn về sớm đang chờ: hẹn giờ bỏ qua (các) đoạn còn thiếu trước nó.
    if (ready.size) timer = timers.setTimeout(skip, wait);
  }

  function skip() {
    timer = null;
    if (!ready.size) return;
    next = Math.min(...ready.keys());
    flush();
  }

  /** Câu gốc của seg đã chốt: biết đoạn đầu tiên của phiên để chờ đúng đoạn. */
  function expect(seg) {
    const n = Number(seg);
    if (next === null && Number.isFinite(n)) next = n;
  }

  /** Bản dịch cuối của seg đã về: text rỗng/null nghĩa là đoạn này không đọc nhưng vẫn đi tiếp. */
  function push(seg, text) {
    const n = Number(seg);
    if (!Number.isFinite(n)) return;
    if (next === null) next = n;
    // Đã đọc hoặc đã bỏ qua: không đọc lại, không đọc ngược.
    if (n < next) return;
    ready.set(n, text ? String(text) : null);
    flush();
  }

  function close() {
    stopTimer();
    ready.clear();
  }

  return { expect, push, close };
}
