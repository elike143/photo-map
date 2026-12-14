-- ============================================================
-- 攝影地圖：資料庫結構與權限規則
-- 用法：Supabase 後台 → SQL Editor → New query → 整份貼上 → Run
-- 可以重複執行（已經存在的東西會略過或覆蓋）
-- ============================================================

-- ---------- 使用者資料 ----------
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  avatar_url   text,
  color        text not null default '#ff7a3d',           -- 地圖上圖釘的顏色
  pin_icon     text not null default 'dot',              -- 地圖上圖釘的樣式（10 種選一）
  invite_code  text not null unique
               default upper(substr(md5(random()::text), 1, 6)), -- 加好友用的 6 碼
  created_at   timestamptz not null default now()
);

alter table public.profiles add column if not exists pin_icon text not null default 'dot';
alter table public.profiles drop constraint if exists profiles_pin_icon_check;
alter table public.profiles add constraint profiles_pin_icon_check
  check (pin_icon in ('dot','pin','camera','heart','star','flower','diamond','flag','paw','mountain'));

-- 有人第一次用 Google 登入時，自動建立他的使用者資料
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  palette text[] := array['#ff7a3d','#3ccf8e','#4da3ff','#ffcc33','#c77dff','#ff5aa5','#2ec4b6','#f15bb5'];
begin
  insert into public.profiles (id, display_name, avatar_url, color)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1), ''),
    new.raw_user_meta_data->>'avatar_url',
    palette[1 + floor(random() * array_length(palette, 1))::int]
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 好友 ----------
-- 一筆代表兩人互為好友；user_a 一律放比較小的 id，避免同一對存兩次
create table if not exists public.friendships (
  user_a     uuid not null references public.profiles(id) on delete cascade,
  user_b     uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

create or replace function public.are_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from friendships
    where user_a = least(a, b) and user_b = greatest(a, b)
  )
$$;

-- 輸入對方的邀請碼加好友（雙方立刻互為好友）
create or replace function public.add_friend(code text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  them public.profiles;
begin
  if me is null then raise exception '請先登入'; end if;
  select * into them from profiles where invite_code = upper(trim(code));
  if them.id is null then raise exception '找不到這個邀請碼'; end if;
  if them.id = me then raise exception '這是你自己的邀請碼'; end if;
  insert into friendships (user_a, user_b)
  values (least(me, them.id), greatest(me, them.id))
  on conflict do nothing;
  return them;
end $$;

-- ---------- 照片 ----------
create table if not exists public.photos (
  id              uuid primary key,
  owner_id        uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  taken_at        timestamptz not null,
  lat             double precision,
  lng             double precision,
  location_source text check (location_source in ('exif', 'manual')),
  address         text,
  note            text not null default '',
  camera          text,
  lens            text,
  f_number        real,
  exposure        real,
  iso             integer,
  focal_length    real,
  width           integer,
  height          integer,
  image_path      text not null,   -- 雲端儲存位置：<owner_id>/<id>.jpg
  thumb_path      text not null,   -- 縮圖：<owner_id>/<id>_t.jpg
  visibility      text not null default 'friends' check (visibility in ('friends', 'private')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists photos_owner_idx on public.photos (owner_id);

-- ---------- 分享連結 ----------
create table if not exists public.shares (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  photo_id   uuid not null references public.photos(id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (photo_id, created_by)
);

-- 拿到連結的人（不用登入）查一張分享的照片；私人照片查不到
create or replace function public.get_share(t text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', p.id, 'taken_at', p.taken_at, 'lat', p.lat, 'lng', p.lng, 'address', p.address,
    'note', p.note, 'camera', p.camera, 'lens', p.lens, 'f_number', p.f_number,
    'exposure', p.exposure, 'iso', p.iso, 'focal_length', p.focal_length,
    'image_path', p.image_path, 'owner_name', o.display_name
  )
  from shares s
  join photos p on p.id = s.photo_id
  join profiles o on o.id = p.owner_id
  where s.token = t and p.visibility = 'friends'
$$;

-- ============================================================
-- 權限規則（Row Level Security）：誰能看、誰能改
-- ============================================================
alter table public.profiles    enable row level security;
alter table public.friendships enable row level security;
alter table public.photos      enable row level security;
alter table public.shares      enable row level security;

-- 使用者資料：看得到自己和好友；只能改自己
drop policy if exists "profiles read"   on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.are_friends(auth.uid(), id));
create policy "profiles update" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- 好友：看得到自己參與的；任一方都能解除好友（新增只能透過 add_friend）
drop policy if exists "friendships read"   on public.friendships;
drop policy if exists "friendships delete" on public.friendships;
create policy "friendships read" on public.friendships for select to authenticated
  using (auth.uid() in (user_a, user_b));
create policy "friendships delete" on public.friendships for delete to authenticated
  using (auth.uid() in (user_a, user_b));

-- 照片：自己的全部看得到；好友的非私人照片看得到；只有自己能新增、修改、刪除
drop policy if exists "photos read"   on public.photos;
drop policy if exists "photos insert" on public.photos;
drop policy if exists "photos update" on public.photos;
drop policy if exists "photos delete" on public.photos;
create policy "photos read" on public.photos for select to authenticated
  using (owner_id = auth.uid()
         or (visibility = 'friends' and public.are_friends(auth.uid(), owner_id)));
create policy "photos insert" on public.photos for insert to authenticated
  with check (owner_id = auth.uid());
create policy "photos update" on public.photos for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "photos delete" on public.photos for delete to authenticated
  using (owner_id = auth.uid());

-- 分享：只能分享自己看得到、而且不是私人的照片
drop policy if exists "shares read"   on public.shares;
drop policy if exists "shares insert" on public.shares;
drop policy if exists "shares delete" on public.shares;
create policy "shares read" on public.shares for select to authenticated
  using (created_by = auth.uid());
create policy "shares insert" on public.shares for insert to authenticated
  with check (created_by = auth.uid() and exists (
    select 1 from public.photos p where p.id = photo_id and p.visibility = 'friends'));
create policy "shares delete" on public.shares for delete to authenticated
  using (created_by = auth.uid());

-- 檔案是不是屬於一張被分享、而且不是私人的照片（給沒登入的人看分享頁用）
create or replace function public.is_shared_file(path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from shares s join photos p on p.id = s.photo_id
    where p.visibility = 'friends' and p.image_path = path
  )
$$;

-- ---------- 資料表存取權（新版 Supabase 不會自動開放，要明確給） ----------
-- 真正誰能看哪一列由上面的權限規則決定；這裡只是讓登入的人「可以碰」這些表
grant usage on schema public to anon, authenticated;
grant select, update                 on public.profiles    to authenticated;
grant select, delete                 on public.friendships to authenticated;
grant select, insert, update, delete on public.photos      to authenticated;
grant select, insert, delete         on public.shares      to authenticated;

grant execute on function public.add_friend(text) to authenticated;
grant execute on function public.is_shared_file(text) to anon, authenticated;
grant execute on function public.get_share(text)  to anon, authenticated;

-- ============================================================
-- 照片檔案的儲存空間（不公開，靠下面的規則決定誰能讀）
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "photo files upload" on storage.objects;
drop policy if exists "photo files read"   on storage.objects;
drop policy if exists "photo files delete" on storage.objects;
drop policy if exists "photo files shared" on storage.objects;

-- 只能上傳到自己的資料夾 <自己的 id>/...
create policy "photo files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
-- 看得到那張照片的資料，就讀得到它的檔案（照片表的權限規則會一起套用）
create policy "photo files read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.photos p where p.image_path = name or p.thumb_path = name)));
-- 只能刪自己的
create policy "photo files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
-- 被分享出去、而且不是私人的照片，沒登入的人也讀得到
create policy "photo files shared" on storage.objects for select to anon
  using (bucket_id = 'photos' and public.is_shared_file(name));
