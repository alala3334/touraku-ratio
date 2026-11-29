-- 市場データ記録アプリ（騰落レシオなど）のメモ用テーブルと画像の置き場所
-- Supabase の「SQL Editor」に全部貼り付けて「Run」を押してください。
-- 保有株管理アプリと同じプロジェクトで実行して大丈夫です（ほかのテーブルには影響しません）。
-- 何度実行しても壊れないように書いてあります。

-- メモ。page はタブの名前（index / sinyou / kairi など。general はどのタブでもない共通のメモ）
create table if not exists public.market_notes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  page        text not null,
  body        text not null default '',
  images      jsonb not null default '[]',   -- 添付（画像・PDF）の一覧。[{kind, path, thumb, name, pages}]
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists market_notes_user_page_idx on public.market_notes (user_id, page, created_at desc);

-- 自分のメモだけ読み書きできる
alter table public.market_notes enable row level security;
drop policy if exists "own market notes" on public.market_notes;
create policy "own market notes" on public.market_notes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 更新日時を自動で入れる
create or replace function public.market_notes_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists market_notes_touch on public.market_notes;
create trigger market_notes_touch before update on public.market_notes
  for each row execute function public.market_notes_touch_updated_at();

-- 別の端末で書いたメモをすぐ反映する（リアルタイム同期）
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'market_notes') then
    alter publication supabase_realtime add table public.market_notes;
  end if;
end;
$$;

-- 画像・PDF の置き場所（非公開）。1ファイル 20MB まで、画像と PDF だけ
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('market-notes', 'market-notes', false, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ファイルは「自分のユーザーID/ファイル名」に置き、自分のフォルダだけ読み書きできる
drop policy if exists "market notes images select" on storage.objects;
create policy "market notes images select" on storage.objects for select to authenticated
  using (bucket_id = 'market-notes' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "market notes images insert" on storage.objects;
create policy "market notes images insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'market-notes' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "market notes images delete" on storage.objects;
create policy "market notes images delete" on storage.objects for delete to authenticated
  using (bucket_id = 'market-notes' and (storage.foldername(name))[1] = auth.uid()::text);
