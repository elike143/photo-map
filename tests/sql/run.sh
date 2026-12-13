#!/usr/bin/env bash
# 資料庫權限（RLS）測試：在本機 Postgres 模擬 Supabase，跑 schema.sql 再用三個身分測誰看得到什麼
# 用法：npm run test:sql（需要本機 Postgres，DB 使用者可用 PGUSER 指定）
set -euo pipefail
cd "$(dirname "$0")"
DB=photo_map_test
dropdb --if-exists "$DB" 2>/dev/null; createdb "$DB"
psql -qX -v ON_ERROR_STOP=1 -c "set client_min_messages=warning" -d "$DB" -f stub.sql -f ../../supabase/schema.sql >/dev/null 2>&1
psql -qX -d "$DB" -f rls.sql 2>&1 | sed -E 's/^psql:[^ ]+ //' > actual.out
dropdb "$DB"
if diff -u expected.out actual.out; then echo "RLS 測試全部符合預期"; rm actual.out; else echo "RLS 結果和預期不同（上面是差異）"; exit 1; fi
