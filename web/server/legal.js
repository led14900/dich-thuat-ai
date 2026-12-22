/**
 * Thông tin pháp lý của trang Điều khoản và Quyền riêng tư (cả web).
 * published = false: hai trang là BẢN NHÁP, chỉ quản trị viên mở được, không có liên kết ở chân trang và sitemap.
 * Chủ trang duyệt nội dung, điền refundPolicy rồi mới đổi thành true.
 */
module.exports = {
  published: false,
  operator: 'Phạm Ngọc Tú',        // người/đơn vị vận hành: đang lấy theo chính sách của app Dịch Cabin, cần xác nhận
  email: 'led14900@gmail.com',     // email hỗ trợ: đang lấy theo email công khai trên trang, cần xác nhận
  refundPolicy: '',                // chính sách hoàn tiền nạp: chưa có, chủ trang quyết định
  effectiveDate: '',               // ngày hiệu lực, VD '01/01/2027'
};
