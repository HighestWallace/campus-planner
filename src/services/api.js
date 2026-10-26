/**
 * 共通APIの接続口。メンバーBもこのインターフェースを利用できます。
 * バックエンド未実装のため、通信やAPIキーの入力・保存は行いません。
 */
export const api = {
  async generateStudyPlan(_input) {
    throw new Error('AI学習計画は準備中です。現在は画面プレビューのみ利用できます。');
  },
  async extractTask(_input) {
    throw new Error('自然言語による課題追加は、課題・Todo画面の実装時に接続します。');
  },
  async decomposeTask(_input) {
    throw new Error('タスク分解は、課題・Todo画面の実装時に接続します。');
  },
};
