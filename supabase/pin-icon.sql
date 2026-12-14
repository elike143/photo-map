-- 2026-12-14 新增「圖釘樣式」：已經跑過舊版 schema.sql 的專案，貼到 SQL Editor 執行一次即可
alter table public.profiles add column if not exists pin_icon text not null default 'dot';
alter table public.profiles drop constraint if exists profiles_pin_icon_check;
alter table public.profiles add constraint profiles_pin_icon_check
  check (pin_icon in ('dot','pin','camera','heart','star','flower','diamond','flag','paw','mountain'));
