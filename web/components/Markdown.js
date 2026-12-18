'use client';
import { useEffect, useMemo, useState } from 'react';
import { Marked } from 'marked';

// temml (~70 kB) chỉ tải khi tài liệu thật sự có công thức. Trong lúc chờ, công thức hiện dạng LaTeX thô.
let temml = null;
let temmlLoading = null;
function loadTemml() {
  if (!temmlLoading) {
    temmlLoading = import('temml').then((m) => { temml = m.default || m; return temml; });
    temmlLoading.catch(() => { temmlLoading = null; }); // lỗi mạng: lần sau thử tải lại
  }
  return temmlLoading;
}

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Chỉ cho liên kết http(s), mailto, neo "#" và đường dẫn tương đối; chặn javascript:, data:, vbscript:...
const safeHref = (href) => {
  const h = String(href || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(h.replace(/[\u0000-\u0020]/g, ''))) return h;
  return /^(https?|mailto):/i.test(h) ? h : null;
};

// Bản marked riêng (không sửa bản dùng chung của thư viện).
const md = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    // Thẻ HTML do model/tài liệu trả về hiện thành chữ, không bao giờ chạy.
    html(token) { return esc(token.text); },
    link(token) {
      const text = this.parser.parseInline(token.tokens);
      const href = safeHref(token.href);
      if (!href) return text;
      // Neo "#mục" và đường dẫn tương đối mở ngay trong trang; chỉ liên kết ra ngoài mới mở tab mới.
      if (!/^(https?|mailto):/i.test(href)) return `<a href="${esc(href)}">${text}</a>`;
      return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>`;
    },
    // Không tự tải ảnh ngoài khi xem trước tài liệu riêng tư: chỉ hiện chú thích ảnh.
    image(token) { return token.text ? `<span class="text-muted">[${esc(token.text)}]</span>` : ''; },
  },
});

// Ký tự giữ chỗ (vùng Private Use) cho công thức và đoạn code, để marked không
// đụng vào `_`, `*`, `\` của LaTeX và không biến `$` trong code thành công thức.
const MATH = (n) => `${n}`;
const CODE = (n) => `${n}`;

/**
 * Tách công thức LaTeX ra khỏi Markdown, cùng quy tắc với lib/markdown-parser.js:
 *   $$…$$ và \[…\]  công thức đứng riêng (có thể nhiều dòng)
 *   $…$ và \(…\)    công thức trong dòng; `$` theo quy tắc Pandoc để "giá $5 và $10"
 *                   vẫn là chữ: sau `$` mở và trước `$` đóng không có dấu cách,
 *                   ngay sau `$` đóng không phải chữ số.
 */
function extractMath(src) {
  const maths = [];
  const codes = [];
  // Code: khối rào ``` hoặc ~~~ (rào dài hơn cũng được, đóng bằng đúng rào mở) và code trong dòng
  // bằng một hay nhiều dấu ` (``a `b` c``). Code thụt lề 4 cách chưa tách riêng.
  let s = src.replace(/(`{3,}|~{3,})[\s\S]*?\1|(`+)(?!`)[^\n]*?[^`\n]\2(?!`)/g, (m) => { codes.push(m); return CODE(codes.length - 1); });
  const put = (latex, display) => { maths.push({ latex: latex.trim(), display }); return MATH(maths.length - 1); };
  s = s
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => put(t, true))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => put(t, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => put(t, false))
    .replace(/(^|[^\\])\$(?=\S)((?:\\.|[^$\\\n])+?)(?<=\S)\$(?!\d)/g, (_, pre, t) => pre + put(t, false));
  s = s.replace(/(\d+)/g, (_, i) => codes[Number(i)] ?? '');
  return { text: s, maths };
}

/** MathML do temml dựng; công thức sai cú pháp hiện chữ đỏ thay vì làm vỡ trang. */
function mathHtml({ latex, display }) {
  if (!temml) return `<code>${esc(latex)}</code>`; // chưa tải xong temml: hiện LaTeX thô
  try {
    return temml.renderToString(latex, { displayMode: display, throwOnError: false });
  } catch {
    return `<code>${esc(latex)}</code>`;
  }
}

function render(text) {
  // Tài liệu tự chứa ký tự giữ chỗ (PDF có font ký hiệu): bỏ đi, kẻo bị hiểu nhầm là công thức/đoạn code.
  const { text: masked, maths } = extractMath(String(text || '').replace(/[-]/g, ''));
  let html = md.parse(masked);
  if (maths.length) {
    // Chỉ dựng MathML ở phần chữ; công thức lọt vào trong thẻ (VD trong địa chỉ liên kết) để dạng chữ đã thoát.
    const ph = /(\d+)/g;
    html = html.split(/(<[^>]*>)/).map((part, k) => part.replace(ph, (_, i) => {
      const m = maths[Number(i)];
      if (!m) return '';
      return k % 2 ? esc(m.latex) : mathHtml(m);
    })).join('');
  }
  // Bảng nhiều cột cuộn ngang trong khung riêng thay vì bị cắt mất.
  html = html.replace(/<table>/g, '<div class="doc-table"><table>').replace(/<\/table>/g, '</table></div>');
  return { html, hasMath: maths.length > 0 };
}

/**
 * Hiển thị Markdown thành định dạng thật (tiêu đề, bảng, in đậm, danh sách, công thức).
 * Thẻ HTML do model trả về hiện thành chữ (renderer html ở trên), liên kết chỉ nhận
 * http(s)/mailto, ảnh ngoài không tự tải: không bao giờ chạy HTML/script lạ.
 * Công thức được tách ra trước khi parse rồi thay bằng MathML do temml sinh (temml tải động khi cần).
 */
export default function Markdown({ text, className = '' }) {
  const [mathReady, setMathReady] = useState(() => !!temml);
  const { html, hasMath } = useMemo(() => render(text), [text, mathReady]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!hasMath || mathReady) return;
    let alive = true;
    loadTemml().then(() => { if (alive) setMathReady(true); }, () => {});
    return () => { alive = false; };
  }, [hasMath, mathReady]);
  return <div className={`doc ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
