// Robô diário (Vercel Cron, ver vercel.json): faz uma consulta pequena no banco do Supabase todo dia,
// para o projeto gratuito não ser pausado por falta de uso (ele pausa depois de ~7 dias parado).
// Assim os avisos do cartão que o celular manda nunca encontram o banco dormindo.
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://vyipbnojljoitpmytzzm.supabase.co';

export default async function handler(req, res) {
    try {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/notificacao`, { method: 'GET' });
        const body = await r.json().catch(() => ({}));
        res.status(r.ok ? 200 : 502).json({ ok: r.ok, supabase: body, at: new Date().toISOString() });
    } catch (e) {
        res.status(502).json({ ok: false, error: String(e) });
    }
}
