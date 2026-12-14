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
               default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), -- 加好友用的 10 碼
  created_at   timestamptz not null default now()
);

alter table public.profiles add column if not exists pin_icon text not null default 'dot';
alter table public.profiles drop constraint if exists profiles_pin_icon_check;
alter table public.profiles add constraint profiles_pin_icon_check
  check (pin_icon in ('dot','pin','camera','heart','star','flower','diamond','flag','paw','mountain'));
-- 已經建好的資料庫也套用新規則（重複執行沒關係）
-- 邀請碼改成 10 碼（約 1 兆種），舊的 6 碼一律換新，避免被亂猜
alter table public.profiles alter column invite_code
  set default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
update public.profiles set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
  where length(invite_code) < 10;
-- 顏色只能是 #RRGGBB，名字不能太長（避免被塞奇怪的內容到好友的畫面）
update public.profiles set color = '#ff7a3d' where color !~ '^#[0-9a-fA-F]{6}$';
update public.profiles set display_name = left(display_name, 60) where char_length(display_name) > 60;
alter table public.profiles drop constraint if exists profiles_color_format;
alter table public.profiles add constraint profiles_color_format check (color ~ '^#[0-9a-fA-F]{6}$');
alter table public.profiles drop constraint if exists profiles_name_length;
alter table public.profiles add constraint profiles_name_length check (char_length(display_name) <= 60);

-- 有人第一次用 Google 登入時，自動建立他的使用者資料
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  palette text[] := array['#ff7a3d','#3ccf8e','#4da3ff','#ffcc33','#c77dff','#ff5aa5','#2ec4b6','#f15bb5'];
begin
  insert into public.profiles (id, display_name, avatar_url, color)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1), ''), 60),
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

-- 輸錯邀請碼的紀錄：一小時內錯太多次就暫停，避免被程式亂猜
create table if not exists public.friend_attempts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists friend_attempts_idx on public.friend_attempts (user_id, at);
alter table public.friend_attempts enable row level security;   -- 沒有任何規則＝一般使用者完全碰不到

-- 輸入對方的邀請碼加好友（雙方立刻互為好友）
-- 找不到時回傳空值（不是丟錯誤），這樣輸錯的紀錄才會留下來
drop function if exists public.add_friend(text);
create function public.add_friend(code text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  them public.profiles;
begin
  if me is null then raise exception '請先登入'; end if;
  if (select count(*) from friend_attempts where user_id = me and at > now() - interval '1 hour') >= 10 then
    raise exception '輸錯太多次，請一小時後再試';
  end if;
  select * into them from profiles where invite_code = upper(trim(code));
  if them.id is null then
    insert into friend_attempts (user_id) values (me);
    return null;
  end if;
  if them.id = me then raise exception '這是你自己的邀請碼'; end if;
  insert into friendships (user_a, user_b)
  values (least(me, them.id), greatest(me, them.id))
  on conflict do nothing;
  return them;
end $$;

-- 換一組新的邀請碼（舊的立刻失效；已經是好友的不受影響）
create or replace function public.regenerate_invite_code()
returns text language plpgsql security definer set search_path = public as $$
declare new_code text;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  update profiles set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
    where id = auth.uid() returning invite_code into new_code;
  return new_code;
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
  pin_icon        text not null default 'dot',   -- 這張照片在地圖上的圖釘樣式（10 種選一）
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists photos_owner_idx on public.photos (owner_id);
alter table public.photos add column if not exists pin_icon text not null default 'dot';
alter table public.photos drop constraint if exists photos_pin_icon_check;
alter table public.photos add constraint photos_pin_icon_check
  check (pin_icon in ('dot','pin','camera','heart','star','flower','diamond','flag','paw','mountain'));
-- 文字欄位長度上限，避免資料庫被灌爆
alter table public.photos drop constraint if exists photos_text_length;
alter table public.photos add constraint photos_text_length check (
  char_length(note) <= 2000 and char_length(coalesce(address, '')) <= 500
  and char_length(coalesce(camera, '')) <= 200 and char_length(coalesce(lens, '')) <= 200) not valid;

-- 每人最多幾張照片／幾個檔案（免費方案總共只有 1GB 檔案空間）
create or replace function public.my_photo_count()
returns bigint language sql stable security definer set search_path = public as $$
  select count(*) from photos where owner_id = auth.uid()
$$;
create or replace function public.my_file_count()
returns bigint language sql stable security definer set search_path = public, storage as $$
  select count(*) from storage.objects
  where bucket_id = 'photos' and name like auth.uid()::text || '/%'
$$;

-- ---------- 分享連結 ----------
create table if not exists public.shares (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  photo_id   uuid not null references public.photos(id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (photo_id, created_by)
);
-- 分享連結 180 天後失效
alter table public.shares add column if not exists expires_at timestamptz not null default now() + interval '180 days';

-- 一個分享連結現在還算不算數：沒過期、照片不是私人、建立連結的人是照片主人或仍是好友
create or replace function public.share_is_live(s public.shares, p public.photos)
returns boolean language sql stable security definer set search_path = public as $$
  select s.expires_at > now() and p.visibility = 'friends'
     and (s.created_by = p.owner_id or are_friends(s.created_by, p.owner_id))
$$;

-- 拿到連結的人（不用登入）查一張分享的照片；私人照片、過期、或建立者已不是好友，都查不到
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
  where s.token = t and share_is_live(s, p)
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
-- 檔案位置一定要是「自己的 id/照片 id.jpg」，不能指向別人的檔案
create policy "photos insert" on public.photos for insert to authenticated
  with check (owner_id = auth.uid()
    and image_path = owner_id::text || '/' || id::text || '.jpg'
    and thumb_path = owner_id::text || '/' || id::text || '_t.jpg'
    and public.my_photo_count() < 3000);
create policy "photos update" on public.photos for update to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid()
    and image_path = owner_id::text || '/' || id::text || '.jpg'
    and thumb_path = owner_id::text || '/' || id::text || '_t.jpg');
create policy "photos delete" on public.photos for delete to authenticated
  using (owner_id = auth.uid());

-- 分享：只能分享自己看得到、而且不是私人的照片
-- 照片主人看得到、也刪得掉別人替他的照片建的連結
drop policy if exists "shares read"   on public.shares;
drop policy if exists "shares insert" on public.shares;
drop policy if exists "shares delete" on public.shares;
create policy "shares read" on public.shares for select to authenticated
  using (created_by = auth.uid()
         or exists (select 1 from public.photos p where p.id = photo_id and p.owner_id = auth.uid()));
create policy "shares insert" on public.shares for insert to authenticated
  with check (created_by = auth.uid() and exists (
    select 1 from public.photos p where p.id = photo_id and p.visibility = 'friends'));
create policy "shares delete" on public.shares for delete to authenticated
  using (created_by = auth.uid()
         or exists (select 1 from public.photos p where p.id = photo_id and p.owner_id = auth.uid()));

-- 檔案是不是屬於一張被分享、而且不是私人的照片（給沒登入的人看分享頁用）
create or replace function public.is_shared_file(path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from shares s join photos p on p.id = s.photo_id
    where p.image_path = path
      and p.owner_id::text = split_part(path, '/', 1)
      and share_is_live(s, p)
  )
$$;

-- ---------- 刪除帳號 ----------
-- App 會先用 Storage API 刪掉自己的所有照片檔，再呼叫這個；
-- 刪掉登入帳號後，使用者資料、照片、好友、分享連結會跟著一起刪除
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ---------- App 的遠端開關（例如 OpenStreetMap 要求時，不用更新 App 就能關掉地址查詢） ----------
create table if not exists public.app_settings (
  key   text primary key,
  value jsonb not null
);
alter table public.app_settings enable row level security;
drop policy if exists "settings read" on public.app_settings;
create policy "settings read" on public.app_settings for select to anon, authenticated using (true);
insert into public.app_settings (key, value) values ('geocode_enabled', 'true') on conflict (key) do nothing;

-- ---------- 資料表存取權（新版 Supabase 不會自動開放，要明確給） ----------
-- 真正誰能看哪一列由上面的權限規則決定；這裡只是讓登入的人「可以碰」這些表
grant usage on schema public to anon, authenticated;
-- 先全部收回，再只給需要的（Supabase 預設會把新表、新函式開放給所有人）
revoke all on public.profiles, public.friendships, public.photos, public.shares,
              public.friend_attempts, public.app_settings from anon, authenticated;
grant select                         on public.profiles    to authenticated;
grant update (display_name, color, pin_icon) on public.profiles to authenticated;   -- 邀請碼、頭像只能由系統改
grant select, delete                 on public.friendships to authenticated;
grant select, insert, update, delete on public.photos      to authenticated;
grant select, insert, delete         on public.shares      to authenticated;
grant select                         on public.app_settings to anon, authenticated;

-- 函式：Postgres 預設任何人都能執行，一律先收回
revoke execute on function public.handle_new_user()                         from public, anon, authenticated;
revoke execute on function public.are_friends(uuid, uuid)                   from public, anon;
revoke execute on function public.add_friend(text)                          from public, anon;
revoke execute on function public.regenerate_invite_code()                  from public, anon;
revoke execute on function public.delete_my_account()                       from public, anon;
revoke execute on function public.my_photo_count()                          from public, anon;
revoke execute on function public.my_file_count()                           from public, anon;
revoke execute on function public.share_is_live(public.shares, public.photos) from public, anon, authenticated;
revoke execute on function public.get_share(text)                           from public;
revoke execute on function public.is_shared_file(text)                      from public;

grant execute on function public.are_friends(uuid, uuid)   to authenticated;   -- 權限規則會用到
grant execute on function public.add_friend(text)          to authenticated;
grant execute on function public.regenerate_invite_code()  to authenticated;
grant execute on function public.delete_my_account()       to authenticated;
grant execute on function public.my_photo_count()          to authenticated;
grant execute on function public.my_file_count()           to authenticated;
grant execute on function public.is_shared_file(text)      to anon, authenticated;
grant execute on function public.get_share(text)           to anon, authenticated;

-- ============================================================
-- 照片檔案的儲存空間（不公開，靠下面的規則決定誰能讀）
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 3145728, array['image/jpeg'])   -- 每個檔案最大 3MB
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "photo files upload" on storage.objects;
drop policy if exists "photo files read"   on storage.objects;
drop policy if exists "photo files delete" on storage.objects;
drop policy if exists "photo files shared" on storage.objects;

-- 只能上傳到自己的資料夾 <自己的 id>/...，每人最多 6000 個檔案（3000 張照片＋縮圖）
create policy "photo files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text
              and public.my_file_count() < 6000);
-- 看得到那張照片的資料，就讀得到它的檔案（照片表的權限規則會一起套用）
-- 照片主人必須就是檔案所在資料夾的主人，避免有人建一筆假照片指向別人的檔案
create policy "photo files read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.photos p
               where p.owner_id::text = (storage.foldername(name))[1]
                 and (p.image_path = name or p.thumb_path = name))));
-- 只能刪自己的
create policy "photo files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
-- 被分享出去、而且不是私人的照片，沒登入的人也讀得到
create policy "photo files shared" on storage.objects for select to anon
  using (bucket_id = 'photos' and public.is_shared_file(name));
