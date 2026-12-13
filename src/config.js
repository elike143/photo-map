// Supabase 連線設定。這兩個值本來就是公開的（會跟網頁一起送到瀏覽器），
// 資料安全靠資料庫的權限規則（supabase/schema.sql），不靠把它們藏起來。
// 兩個都空白時，App 會以「單機模式」執行：不用登入，資料只存在這支手機。
// （測試時可以用環境變數 VITE_SUPABASE_URL / VITE_SUPABASE_KEY 蓋過）
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? 'https://dguapsawyevbjazzdvoo.supabase.co'
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY ?? 'sb_publishable_oVZVa6GeRsPofQ1DyE5Ftg_AYvydHTl'   // Publishable key（sb_publishable_ 開頭）

export const CLOUD = Boolean(SUPABASE_URL && SUPABASE_KEY)
