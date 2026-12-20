// Edge Function "pluggy-sync": busca os lançamentos das contas ligadas no Meu Pluggy (Open Finance).
// A chave do Pluggy fica SÓ aqui, nos segredos do Supabase (PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET),
// nunca no código do app, porque o repositório no GitHub é público.
// Esta função NÃO grava nada no banco: devolve os lançamentos para a tela Importar, onde você revisa.
import { createClient } from 'npm:@supabase/supabase-js@2';

const PLUGGY_API = 'https://api.pluggy.ai';
const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function pluggy(path: string, apiKey: string) {
    const res = await fetch(`${PLUGGY_API}${path}`, { headers: { 'X-API-KEY': apiKey } });
    if (!res.ok) throw new Error(`Pluggy ${path.split('?')[0]} respondeu ${res.status}`);
    return res.json();
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

    // Só quem está logado no app pode chamar, e cada um só vê as próprias conexões
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return json({ error: 'Faça login de novo no app.' }, 401);

    const itemIds: string[] = user.user_metadata?.app_prefs?.bankItems ?? [];
    if (itemIds.length === 0) return json({ error: 'Nenhuma conexão do Meu Pluggy cadastrada ainda.' }, 400);

    const clientId = Deno.env.get('PLUGGY_CLIENT_ID');
    const clientSecret = Deno.env.get('PLUGGY_CLIENT_SECRET');
    if (!clientId || !clientSecret) return json({ error: 'Chave do Pluggy não configurada nos segredos do Supabase.' }, 500);

    const { from } = await req.json().catch(() => ({ from: undefined }));
    const since = /^\d{4}-\d{2}-\d{2}$/.test(from ?? '')
        ? from
        : new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10); // padrão: últimos 30 dias

    try {
        const authRes = await fetch(`${PLUGGY_API}/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clientId, clientSecret }),
        });
        if (!authRes.ok) throw new Error(`Pluggy /auth respondeu ${authRes.status}`);
        const { apiKey } = await authRes.json();

        const accounts: unknown[] = [];
        const transactions: unknown[] = [];
        for (const itemId of itemIds) {
            const accs = await pluggy(`/accounts?itemId=${encodeURIComponent(itemId)}`, apiKey);
            for (const acc of accs.results ?? []) {
                accounts.push({ id: acc.id, name: acc.marketingName || acc.name, number: acc.number, type: acc.type, balance: acc.balance });
                let page = 1, totalPages = 1;
                do {
                    const txs = await pluggy(`/transactions?accountId=${acc.id}&from=${since}&pageSize=500&page=${page}`, apiKey);
                    totalPages = txs.totalPages ?? 1;
                    for (const t of txs.results ?? []) {
                        if (t.status === 'PENDING') continue; // só lançamentos já confirmados pelo banco
                        transactions.push({
                            externalId: t.id,
                            accountId: acc.id,
                            date: String(t.date).slice(0, 10),
                            description: t.description || t.descriptionRaw || 'Lançamento do banco',
                            amount: Math.abs(Number(t.amount)),
                            // No Pluggy, DEBIT = saiu dinheiro (ou compra no cartão), CREDIT = entrou
                            type: t.type === 'CREDIT' ? 'revenue' : 'expense',
                        });
                    }
                    page++;
                } while (page <= totalPages);
            }
        }
        return json({ since, accounts, transactions });
    } catch (e) {
        console.error(e);
        return json({ error: 'Não consegui falar com o Meu Pluggy agora. Tente de novo em alguns minutos.' }, 502);
    }
});
