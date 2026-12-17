// Số liệu chiến dịch dùng chung cho banner.html (điền vào ảnh) và render.js (đối chiếu với cấu hình
// của web và với bài đăng noi-dung-bai-dang.md trước khi xuất ảnh). Đổi giá / quà tặng thì chỉ sửa ở đây,
// chạy lại render.js: lệch với bài đăng hay với mặc định của web thì render.js dừng và nói chỗ lệch.
(function (c) {
  if (typeof module !== 'undefined' && module.exports) module.exports = c;
  else window.CAMPAIGN = c;
})({
  domain: 'dich.airender.vn',
  // Gói nạp in trên banner: 100 credit = 150.000đ (1.500đ / credit). 1 credit = 1 USD phí AI.
  packCredits: 100,
  vndPerCredit: 1500,
  // Quà đăng ký cho tài khoản Google mới (credit).
  signupBonus: 5,
  // Số ngôn ngữ đích trên trang dịch (web/server/ingest.js LANGUAGES).
  languages: 18,
});
