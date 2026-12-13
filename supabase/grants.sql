-- 補充：讓登入的使用者可以存取資料表（schema.sql 新版已包含，這份給已經跑過舊版的人補跑）
-- ---------- 資料表存取權（新版 Supabase 不會自動開放，要明確給） ----------
-- 真正誰能看哪一列由上面的權限規則決定；這裡只是讓登入的人「可以碰」這些表
grant usage on schema public to anon, authenticated;
grant select, update                 on public.profiles    to authenticated;
grant select, delete                 on public.friendships to authenticated;
grant select, insert, update, delete on public.photos      to authenticated;
grant select, insert, delete         on public.shares      to authenticated;
