// Edge Function "email-ingest": recebe os e-mails de aviso do banco que o robô do seu Gmail (Apps Script) manda,
// transforma em lançamentos e guarda em pending_imports para você revisar na tela Importar.
// Não grava direto em transactions: nada entra no seu saldo sem você revisar.
//
// Segredos no Supabase (você mesmo coloca em Edge Functions > Secrets):
//   EMAIL_INGEST_TOKEN   = uma senha longa inventada por você, a mesma que vai no robô do Gmail
//   EMAIL_INGEST_USER_ID = o seu id de usuário no app (Authentication > Users)
// Publicar com: supabase functions deploy email-ingest --no-verify-jwt   (o robô entra pelo token, não por login)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { parseBankEmail, type BankEmail } from '../_shared/bankEmail.ts';

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function sameToken(a: string, b: string) {
    // Comparação em tempo constante, para o token não poder ser adivinhado aos poucos
    if (!a || !b || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
    if (!sameToken(req.headers.get('x-ingest-token') ?? '', Deno.env.get('EMAIL_INGEST_TOKEN') ?? '')) return json({ error: 'Token inválido' }, 401);

    const userId = Deno.env.get('EMAIL_INGEST_USER_ID');
    if (!userId) return json({ error: 'EMAIL_INGEST_USER_ID não configurado' }, 500);

    const { messages } = await req.json().catch(() => ({ messages: [] })) as { messages: BankEmail[] };
    if (!Array.isArray(messages) || messages.length > 200) return json({ error: 'Envie até 200 e-mails por vez' }, 400);

    const rows = messages.map(parseBankEmail).filter(Boolean).map(t => ({
        user_id: userId,
        external_id: t!.externalId,
        date: t!.date,
        description: t!.description,
        amount: t!.amount,
        type: t!.type,
        kind: t!.kind,
        source: t!.source,
        suggested_selected: t!.selected,
    }));

    if (rows.length > 0) {
        const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
        // O mesmo e-mail mandado duas vezes não duplica
        const { error } = await admin.from('pending_imports').upsert(rows, { onConflict: 'user_id,external_id', ignoreDuplicates: true });
        if (error) { console.error(error); return json({ error: 'Erro ao gravar' }, 500); }
    }
    // Devolve os ids lidos para o robô marcar no Gmail (inclusive os que não eram lançamento)
    return json({ received: messages.length, saved: rows.length, processedIds: messages.map(m => m.id) });
});
