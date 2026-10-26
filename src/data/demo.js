// UI専用のサンプル。授業・課題・計画は今後それぞれの保存層から取得します。
export const courses = [
  { id: 'c1', name: 'ネットワーク演習', day: 0, period: 1, room: '情報棟 302', teacher: '田中先生', color: 'sage', category: '専門科目', code: 'NET201' },
  { id: 'c2', name: '情報数学', day: 0, period: 3, room: '本館 201', teacher: '山本先生', color: 'blue', category: '基礎科目', code: 'MTH102' },
  { id: 'c3', name: 'プログラミング II', day: 1, period: 0, room: '情報棟 401', teacher: '佐藤先生', color: 'peach', category: '専門科目', code: 'PRG202' },
  { id: 'c4', name: '英語コミュニケーション', day: 1, period: 2, room: '本館 105', teacher: 'Smith先生', color: 'lavender', category: '共通科目', code: 'ENG101' },
  { id: 'c5', name: 'データベース', day: 2, period: 1, room: '情報棟 303', teacher: '鈴木先生', color: 'sand', category: '専門科目', code: 'DBS201' },
  { id: 'c6', name: 'ネットワーク演習', day: 2, period: 3, room: '情報棟 302', teacher: '田中先生', color: 'sage', category: '専門科目', code: 'NET201' },
  { id: 'c7', name: 'Webデザイン', day: 3, period: 0, room: '実習棟 202', teacher: '高橋先生', color: 'rose', category: '専門科目', code: 'WEB201' },
  { id: 'c8', name: 'プログラミング II', day: 3, period: 2, room: '情報棟 401', teacher: '佐藤先生', color: 'peach', category: '専門科目', code: 'PRG202' },
  { id: 'c9', name: 'キャリアデザイン', day: 4, period: 1, room: '本館 101', teacher: '渡辺先生', color: 'blue', category: '共通科目', code: 'CAR101' },
  { id: 'c10', name: 'ゼミナール', day: 4, period: 3, room: '研究棟 205', teacher: '伊藤先生', color: 'lavender', category: '専門科目', code: 'SEM201' },
];

export const periods = [
  { start: '09:00', end: '10:30' },
  { start: '10:40', end: '12:10' },
  { start: '13:00', end: '14:30' },
  { start: '14:40', end: '16:10' },
  { start: '16:20', end: '17:50' },
];

export const weekdays = ['月', '火', '水', '木', '金'];
export const courseColors = ['sage', 'blue', 'peach', 'lavender', 'sand', 'rose'];
