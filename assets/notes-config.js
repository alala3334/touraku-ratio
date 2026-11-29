// メモ機能の接続先（保有株管理アプリと同じ Supabase プロジェクト）
// Supabase の Project Settings → Data API / API Keys で確認できる値を入れる。
// ここに入れてよいのは「Project URL」と「publishable（anon）」キーだけ。
// 「secret」「service_role」と書かれたキーは絶対に入れないこと（このリポジトリは公開されています）。
// publishable キーは公開しても大丈夫なキーで、メモは本人しか読めないように Supabase 側で守っています。
window.NOTES_CONFIG = {
  url: 'https://bnnccaqbbkboezrypnlq.supabase.co',
  key: 'sb_publishable_cL2BD-qyIv_-OFjt7LKVrw_ZuFCakqt',
};
