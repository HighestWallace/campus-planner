import { createCourseStore } from './course-store.js';

// ブラウザ内で共有するインスタンス。Todo側はgetCourses()で授業一覧を参照できます。
export const courseStore = createCourseStore({
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
});
