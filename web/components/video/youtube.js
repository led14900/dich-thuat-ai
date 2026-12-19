'use client';
/** Nạp YouTube IFrame Player API chính thức (một lần cho cả trang). Lỗi mạng/chặn quảng cáo → Promise bị từ chối. */
let loading = null;

export function loadYouTubeApi(timeoutMs = 15000) {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    const timer = setTimeout(() => fail(), timeoutMs);
    function fail() {
      clearTimeout(timer);
      loading = null; // cho thử lại lần sau
      reject(new Error('Không tải được trình phát YouTube. Kiểm tra mạng hoặc tắt chặn quảng cáo rồi tải lại trang.'));
    }
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      try { prev?.(); } catch {}
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = fail;
    document.head.appendChild(s);
  });
  return loading;
}
