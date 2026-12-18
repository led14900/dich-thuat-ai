'use client';
/**
 * Giá trị đổi nhanh trong phiên (mức âm thanh ~8 lần/giây, đồng hồ mỗi giây) không nằm trong state của
 * cả trang: chỉ component nhỏ đăng ký mới vẽ lại, phần còn lại của trang Cabin đứng yên.
 */
import { useSyncExternalStore } from 'react';

export function createLiveValue(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const fn of listeners) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function useLiveValue(store) {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
