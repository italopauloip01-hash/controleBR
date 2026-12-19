-- Open Finance (Meu Pluggy): guarda o id do lançamento no banco para nunca importar o mesmo duas vezes.
-- Só ADICIONA uma coluna e um índice. Não apaga nem altera nenhum dado existente.
-- Lançamentos antigos e os importados por OFX/CSV ficam com external_id NULL (NULLs não conflitam no índice).
alter table public.transactions add column if not exists external_id text;

create unique index if not exists transactions_user_external_id_key
    on public.transactions (user_id, external_id);
