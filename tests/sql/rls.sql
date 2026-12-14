grant all on all tables in schema public, storage to anon, authenticated;
\set ON_ERROR_STOP 0
insert into auth.users values ('11111111-1111-1111-1111-111111111111','yiru@x.com','{"full_name":"羿茹"}'),
 ('22222222-2222-2222-2222-222222222222','yj@x.com','{"full_name":"佑濬"}'),
 ('33333333-3333-3333-3333-333333333333','z@x.com','{"full_name":"路人"}') on conflict do nothing;
select display_name, length(invite_code) from profiles order by display_name;
update profiles set invite_code='AAAAAA' where id='11111111-1111-1111-1111-111111111111';
-- 羿茹上傳兩張（一張私人）
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into photos(id,taken_at,lat,lng,image_path,thumb_path) values ('aaaaaaaa-0000-0000-0000-000000000001',now(),25,121,'11111111-1111-1111-1111-111111111111/a1.jpg','11111111-1111-1111-1111-111111111111/a1_t.jpg');
insert into photos(id,taken_at,image_path,thumb_path,visibility) values ('aaaaaaaa-0000-0000-0000-000000000002',now(),'11111111-1111-1111-1111-111111111111/a2.jpg','x','private');
insert into storage.objects(bucket_id,name) values ('photos','11111111-1111-1111-1111-111111111111/a1.jpg'),('photos','11111111-1111-1111-1111-111111111111/a2.jpg');
\echo '-- 冒名上傳到別人資料夾（應失敗）'
insert into storage.objects(bucket_id,name) values ('photos','22222222-2222-2222-2222-222222222222/evil.jpg');
\echo '-- 冒名以別人身分新增照片（應失敗）'
insert into photos(id,owner_id,taken_at,image_path,thumb_path) values (gen_random_uuid(),'22222222-2222-2222-2222-222222222222',now(),'a','b');
-- 佑濬：還不是好友
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
\echo '-- 非好友看到幾張（應 0）'
select count(*) from photos;
select display_name from add_friend(' aaaaaa ');
\echo '-- 好友看到幾張（應 1，私人的看不到）'
select id from photos;
\echo '-- 好友讀檔案（應只有 a1）'
select name from storage.objects;
\echo '-- 好友改照片（應 0 列）'
update photos set note='hack' where id='aaaaaaaa-0000-0000-0000-000000000001';
\echo '-- 分享私人照片（應失敗）'
insert into shares(photo_id) values ('aaaaaaaa-0000-0000-0000-000000000002');
insert into shares(photo_id) values ('aaaaaaaa-0000-0000-0000-000000000001') returning length(token);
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
