-- 2026-12-14 圖釘樣式改成「每張照片各自選」：已建好的專案貼到 SQL Editor 執行一次即可
alter table public.photos add column if not exists pin_icon text not null default 'dot';
alter table public.photos drop constraint if exists photos_pin_icon_check;
alter table public.photos add constraint photos_pin_icon_check
  check (pin_icon in ('dot','pin','camera','heart','star','flower','diamond','flag','paw','mountain'));
