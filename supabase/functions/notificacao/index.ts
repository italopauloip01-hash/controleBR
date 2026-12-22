// Edge Function "notificacao": recebe do celular (MacroDroid ou app parecido) o texto de cada aviso
// de compra do cartão / Pix, entende o valor e o lugar, e guarda em pending_imports para você conferir
// na tela Importar. Não mexe no saldo sozinha: nada entra nas contas sem você confirmar.
//
// Segurança: o celular manda a "chave do celular" no cabeçalho x-chave. Essa chave é gerada no app,
// em Configurações; aqui no servidor só fica o "resumo" dela (hash), nunca a chave em si.
// GET sem chave responde "ok" e faz uma consulta leve no banco: é o que o robô diário usa
// para o Supabase não pausar o projeto por falta de uso.
// Publicar com verify_jwt desligado (quem entra é o celular, pela chave).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { parseCardNotification, notificationId, type PhoneNotification } from '../_shared/cardNotification.ts';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type, x-chave',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function sha256Hex(s: string) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    if (req.method === 'GET') {
        // Mantém o projeto acordado: uma consulta pequena de verdade no banco
        const { error } = await admin.from('device_tokens').select('id', { head: true, count: 'exact' });
        return json({ ok: !error, at: new Date().toISOString() }, error ? 500 : 200);
    }
    if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

    const key = req.headers.get('x-chave')?.trim() ?? '';
    if (key.length < 20) return json({ error: 'Chave do celular ausente' }, 401);
    const { data: device } = await admin.from('device_tokens').select('id, user_id').eq('token_hash', await sha256Hex(key)).maybeSingle();
    if (!device) return json({ error: 'Chave do celular inválida' }, 401);

    const body = await req.json().catch(() => null) as (PhoneNotification & { notifications?: PhoneNotification[] }) | null;
    if (!body) return json({ error: 'Corpo inválido' }, 400);
    const list = Array.isArray(body.notifications) ? body.notifications.slice(0, 50) : [body];

    const rows = [];
    for (const n of list) {
        const parsed = parseCardNotification(n);
        if (!parsed) continue;
        rows.push({
            user_id: device.user_id,
            external_id: await notificationId(n, parsed),
            date: parsed.date,
            description: parsed.description,
            amount: parsed.amount,
            type: parsed.type,
            kind: parsed.kind,
            source: parsed.source,
            suggested_selected: true,
        });
    }

    if (rows.length > 0) {
        const { error } = await admin.from('pending_imports').upsert(rows, { onConflict: 'user_id,external_id', ignoreDuplicates: true });
        if (error) { console.error(error); return json({ error: 'Erro ao gravar' }, 500); }
    }
    await admin.from('device_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', device.id);
    return json({ recebidas: list.length, lancamentos: rows.length });
});
