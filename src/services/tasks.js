import { createTaskStore } from './task-store.js';

// ブラウザ内で共有する課題・Todoのインスタンス（メンバーB）。
export const taskStore = createTaskStore({
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
});
