-- Supabase 本來就讓登入者碰 storage.objects（再由權限規則把關）；public 的表只用 schema.sql 給的權限
grant select, insert, delete on storage.objects to anon, authenticated;
\set ON_ERROR_STOP 0
insert into auth.users values ('11111111-1111-1111-1111-111111111111','yiru@x.com','{"full_name":"羿茹"}'),
 ('22222222-2222-2222-2222-222222222222','yj@x.com','{"full_name":"佑濬"}'),
 ('33333333-3333-3333-3333-333333333333','z@x.com','{"full_name":"路人"}') on conflict do nothing;
select display_name, length(invite_code) from profiles order by display_name;
update profiles set invite_code='AAAAAAAAAA' where id='11111111-1111-1111-1111-111111111111';
-- 羿茹上傳兩張（一張私人）
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into photos(id,taken_at,lat,lng,image_path,thumb_path) values ('aaaaaaaa-0000-0000-0000-000000000001',now(),25,121,'11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001.jpg','11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001_t.jpg');
insert into photos(id,taken_at,image_path,thumb_path,visibility) values ('aaaaaaaa-0000-0000-0000-000000000002',now(),'11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000002.jpg','11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000002_t.jpg','private');
insert into storage.objects(bucket_id,name) values ('photos','11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001.jpg'),('photos','11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000002.jpg');
\echo '-- 照片檔案位置指向別處（應失敗）'
insert into photos(id,taken_at,image_path,thumb_path) values ('aaaaaaaa-0000-0000-0000-000000000009',now(),'11111111-1111-1111-1111-111111111111/other.jpg','11111111-1111-1111-1111-111111111111/other_t.jpg');
\echo '-- 冒名上傳到別人資料夾（應失敗）'
insert into storage.objects(bucket_id,name) values ('photos','22222222-2222-2222-2222-222222222222/evil.jpg');
\echo '-- 冒名以別人身分新增照片（應失敗）'
insert into photos(id,owner_id,taken_at,image_path,thumb_path) values (gen_random_uuid(),'22222222-2222-2222-2222-222222222222',now(),'a','b');
-- 佑濬：還不是好友
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
\echo '-- 非好友看到幾張（應 0）'
select count(*) from photos;
\echo '-- 用 anon 呼叫 are_friends（應被拒）'
reset role; set role anon;
select are_friends('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222');
reset role; set role authenticated;
\echo '-- 輸錯邀請碼（應回傳空值）'
select add_friend('ZZZZZZZZZZ') is null as not_found;
\echo '-- 自己改邀請碼或改成奇怪顏色（應被拒）'
update profiles set invite_code = 'MINE000000' where id = auth.uid();
update profiles set color = 'url(https://evil.example/x)' where id = auth.uid();
select display_name from add_friend(' aaaaaaaaaa ');
\echo '-- 好友看到幾張（應 1，私人的看不到）'
select id from photos;
\echo '-- 好友讀檔案（應只有 a1）'
select name from storage.objects;
\echo '-- 好友改照片（應 0 列）'
update photos set note='hack' where id='aaaaaaaa-0000-0000-0000-000000000001';
\echo '-- 分享私人照片（應失敗）'
insert into shares(photo_id) values ('aaaaaaaa-0000-0000-0000-000000000002');
insert into shares(photo_id) values ('aaaaaaaa-0000-0000-0000-000000000001') returning length(token);
\echo '-- 偽造一筆照片指向羿茹的私人照片檔（應失敗）'
insert into photos(id,taken_at,image_path,thumb_path) values ('bbbbbbbb-0000-0000-0000-000000000001',now(),'11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000002.jpg','x');
\echo '-- 好友讀羿茹私人照片檔（應 0）'
select count(*) from storage.objects where name like '%000000000002%';
\echo '-- 看得到的使用者'
select display_name from profiles order by 1;
-- 路人
select set_config('request.jwt.claim.sub','33333333-3333-3333-3333-333333333333',false);
\echo '-- 路人看到（應 0 / 0 / 只有自己）'
select count(*) from photos; select count(*) from storage.objects; select display_name from profiles;
-- 沒登入的人用分享連結
reset role; select token from public.shares limit 1 \gset
set role anon; select set_config('request.jwt.claim.sub','',false);
\echo '-- 匿名用分享連結看照片（應顯示羿茹）'
select get_share(:'token')->>'owner_name' as owner;
\echo '-- 匿名用亂猜的連結（應空白）'
select get_share('nope') is null as blocked;
\echo '-- 匿名讀檔案（應只有被分享的 a1）'
select name from storage.objects;
\echo '-- 匿名直接讀照片表（應 0 筆或被拒）'
select count(*) from photos;
-- 圖釘樣式
reset role; set role authenticated; select set_config('request.jwt.claim.sub','33333333-3333-3333-3333-333333333333',false) \g /dev/null
\echo '-- 換自己的圖釘樣式（應成功）'
update profiles set pin_icon='star' where id='33333333-3333-3333-3333-333333333333' returning pin_icon;
\echo '-- 不存在的樣式（應失敗）'
update profiles set pin_icon='<script>' where id='33333333-3333-3333-3333-333333333333';
\echo '-- 改別人的圖釘（應 0 列）'
update profiles set pin_icon='heart' where id='11111111-1111-1111-1111-111111111111' returning pin_icon;
\echo '-- 解除好友後，佑濬建的分享連結失效（應 t）'
reset role; delete from friendships;
set role anon; select get_share(:'token') is null as blocked;
\echo '-- 匿名讀檔案（應 0）'
select count(*) from storage.objects;
reset role; insert into friendships values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222');
\echo '-- 羿茹看得到並刪除佑濬替她照片建的連結（應 1 / DELETE 1）'
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select count(*) from shares;
delete from shares;
\echo '-- 過期的連結（應 t）'
reset role; insert into shares(photo_id, created_by, expires_at, token) values ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111', now() - interval '1 day', 'expired');
set role anon; select get_share('expired') is null as blocked;
reset role;
\echo '-- 邀請碼長度'
select distinct length(invite_code) from profiles;
