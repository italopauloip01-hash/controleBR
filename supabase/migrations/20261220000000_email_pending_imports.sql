-- Lançamentos que chegaram pelos e-mails do banco/cartão e esperam sua revisão na tela Importar.
-- Tabela NOVA: não altera nem apaga nada do que já existe.
create table if not exists public.pending_imports (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    external_id text not null,              -- "email:<id do Gmail>"
    date date not null,
    description text not null,
    amount numeric not null check (amount > 0),
    type text not null check (type in ('expense', 'revenue')),
    kind text,                              -- pix_out, pix_in, card_purchase, bill_payment
    source text,                            -- Nubank, Nubank PJ, PicPay...
    suggested_selected boolean not null default true,
    status text not null default 'pending' check (status in ('pending', 'imported', 'ignored')),
    created_at timestamptz not null default now(),
    unique (user_id, external_id)
);

create index if not exists pending_imports_user_status_idx on public.pending_imports (user_id, status);

alter table public.pending_imports enable row level security;

-- Você só vê e mexe nos seus. Quem grava é a função email-ingest (com a chave de serviço), não o app.
create policy "pending_imports_select_own" on public.pending_imports
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "pending_imports_update_own" on public.pending_imports
    for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "pending_imports_delete_own" on public.pending_imports
    for delete to authenticated using ((select auth.uid()) = user_id);
