-- Datoteke v Cloudflare R2 (do 2 GB) namesto v Supabase Storage (do 50 MB).
-- Datoteke nalaga/prenaša brskalnik neposredno v/iz R2 prek podpisanih URL-jev,
-- ki jih izda Edge Function `r2` (supabase/functions/r2) — ta preverja pravice
-- (enako kot politike na storage.objects v 007/008) z uporabnikovo prijavo.
-- Ključ v R2: <seri|chat>/<sender_id>/<uuid>; hrambo ureja lifecycle pravilo
-- v R2 (seri/ 2 dni, chat/ 31 dni).
--
-- Stolpec r2 loči nove datoteke od starih (še v Supabase Storage); stare
-- vrstice ostanejo r2 = false in se berejo kot prej, dokler ne potečejo.
-- Idempotentno.

alter table public.seri_transfers add column if not exists r2 boolean not null default false;
alter table public.chat_messages add column if not exists r2 boolean not null default false;

-- Meja velikosti: 50 MB → 2 GB
alter table public.seri_transfers drop constraint if exists seri_transfers_size_check;
alter table public.seri_transfers
  add constraint seri_transfers_size_check check (size >= 0 and size <= 2147483648);

alter table public.chat_messages drop constraint if exists chat_messages_file_size_check;
alter table public.chat_messages
  add constraint chat_messages_file_size_check check (file_size >= 0 and file_size <= 2147483648);
