-- Chaves do celular: deixam o celular mandar os avisos do cartão para o controle BR.
-- Tabela NOVA: não altera nem apaga nada do que já existe.
-- Só o "resumo" (hash SHA-256) da chave fica salvo; a chave aparece uma vez só, no app.
create table if not exists public.device_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    token_hash text not null unique,
    label text not null default 'Celular',
    created_at timestamptz not null default now(),
    last_used_at timestamptz
);

create index if not exists device_tokens_user_idx on public.device_tokens (user_id);

alter table public.device_tokens enable row level security;

create policy "device_tokens_select_own" on public.device_tokens
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "device_tokens_insert_own" on public.device_tokens
    for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "device_tokens_delete_own" on public.device_tokens
    for delete to authenticated using ((select auth.uid()) = user_id);
