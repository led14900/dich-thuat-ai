import { cache } from 'react';
import { currentUser as loadCurrentUser } from '@/server/session';

// Một lần đọc phiên + truy vấn DB cho mỗi lượt render: Header, MobileNav và trang dùng chung kết quả.
// Route handler (app/api) vẫn gọi thẳng server/session.
export const currentUser = cache(loadCurrentUser);
