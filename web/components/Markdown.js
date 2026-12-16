'use client';
import { marked } from 'marked';

marked.setOptions({ gfm: true, breaks: false });

/**
 * Hiển thị Markdown thành định dạng thật (tiêu đề, bảng, in đậm, danh sách).
 * Chặn mọi thẻ HTML do model trả về bằng cách thoát "<" trước khi parse — chỉ
 * Markdown được render, không bao giờ chạy HTML/script lạ.
 */
export default function Markdown({ text, className = '' }) {
  const html = marked.parse(String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  return <div className={`doc ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
