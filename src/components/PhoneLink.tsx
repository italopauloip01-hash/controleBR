import { useEffect, useState } from 'react';
import { Smartphone, KeyRound, Copy, Trash2, CheckCircle2, Loader2, BellRing } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';

interface DeviceToken { id: string; label: string; created_at: string; last_used_at: string | null }

// Endereço que o celular chama a cada aviso de compra (Edge Function "notificacao")
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://vyipbnojljoitpmytzzm.supabase.co';
export const NOTIFY_URL = `${SUPABASE_URL}/functions/v1/notificacao`;

async function sha256Hex(s: string) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function newKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return 'cbr_' + Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'ainda não usou';

// Liga o celular ao controle BR: gera a "chave do celular" que o MacroDroid manda junto com cada aviso.
export default function PhoneLink() {
    const { user } = useAuth();
    const { showToast, confirmAction } = useNotification();
    const [devices, setDevices] = useState<DeviceToken[]>([]);
    const [freshKey, setFreshKey] = useState('');
    const [busy, setBusy] = useState(false);

    const load = async () => {
        const { data } = await supabase.from('device_tokens').select('id, label, created_at, last_used_at').order('created_at', { ascending: false });
        setDevices((data ?? []) as DeviceToken[]);
    };
    useEffect(() => { load(); }, []);

    const create = async () => {
        if (!user) return;
        setBusy(true);
        try {
            const key = newKey();
            const { error } = await supabase.from('device_tokens').insert({ user_id: user.id, token_hash: await sha256Hex(key), label: 'Celular' });
            if (error) throw error;
            setFreshKey(key);
            await load();
        } catch (e) {
            console.error(e);
            showToast('Não consegui gerar a chave agora. Tente de novo.', 'error');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (d: DeviceToken) => {
        const ok = await confirmAction({ title: 'Desligar celular', message: 'Esse celular para de mandar os avisos. Quer desligar?', confirmText: 'Desligar', cancelText: 'Manter' });
        if (!ok) return;
        await supabase.from('device_tokens').delete().eq('id', d.id);
        await load();
    };

    const copy = async (text: string, what: string) => {
        try { await navigator.clipboard.writeText(text); showToast(`${what} copiado!`, 'success'); }
        catch { showToast('Segure o texto para copiar.', 'info'); }
    };

    return (
        <div className="space-y-6 animate-fade-in">
            <div>
                <h3 className="text-xl font-black text-[var(--text-primary)] tracking-tight mb-1">Avisos do celular</h3>
                <p className="text-sm font-medium text-[var(--text-secondary)]">
                    Toda compra no cartão ou Pix que o seu banco avisar no celular cai aqui sozinha, para você só conferir.
                </p>
            </div>

            <div className="card-soft p-5 flex flex-col gap-4">
                <div className="flex items-center gap-3">
                    <div className="icon-chip bg-[var(--accent-soft)] text-[var(--accent)]"><KeyRound size={20} /></div>
                    <div className="flex-1">
                        <p className="font-black text-[var(--text-primary)]">1. Gere a chave do celular</p>
                        <p className="text-xs text-[var(--text-secondary)]">Ela aparece uma vez só. Cole no MacroDroid, no passo do cabeçalho <code>x-chave</code>.</p>
                    </div>
                </div>
                {freshKey ? (
                    <div className="rounded-2xl border-2 border-dashed border-[var(--accent)] p-4 flex flex-col gap-2">
                        <code className="text-sm font-bold break-all text-[var(--text-primary)]">{freshKey}</code>
                        <button type="button" onClick={() => copy(freshKey, 'Chave')} className="btn-accent self-start"><Copy size={16} /> Copiar chave</button>
                    </div>
                ) : (
                    <button type="button" onClick={create} disabled={busy} className="btn-accent self-start">
                        {busy ? <Loader2 size={16} className="animate-spin" /> : <Smartphone size={16} />} Gerar chave do celular
                    </button>
                )}
            </div>

            <div className="card-soft p-5 flex flex-col gap-3">
                <div className="flex items-center gap-3">
                    <div className="icon-chip bg-[var(--accent-soft)] text-[var(--accent)]"><BellRing size={20} /></div>
                    <div className="flex-1">
                        <p className="font-black text-[var(--text-primary)]">2. Endereço para o MacroDroid</p>
                        <p className="text-xs text-[var(--text-secondary)]">Use na ação "Requisição HTTP", método POST.</p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-bold break-all p-3 rounded-xl bg-[var(--bg-secondary)] text-[var(--text-primary)]">{NOTIFY_URL}</code>
                    <button type="button" onClick={() => copy(NOTIFY_URL, 'Endereço')} className="p-3 rounded-xl bg-[var(--bg-secondary)] text-[var(--text-secondary)]" aria-label="Copiar endereço"><Copy size={16} /></button>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                    Corpo (JSON): <code>{'{"app":"[app_name]","title":"[notification_title]","text":"[notification]"}'}</code>
                </p>
            </div>

            {devices.length > 0 && (
                <div className="flex flex-col gap-2">
                    <p className="text-[10px] font-black uppercase tracking-widest text-[var(--text-secondary)]">Celulares ligados</p>
                    {devices.map(d => (
                        <div key={d.id} className="flex items-center gap-3 p-4 rounded-2xl bg-[var(--bg-secondary)]">
                            <CheckCircle2 size={18} className="text-[var(--color-receita)]" />
                            <div className="flex-1">
                                <p className="font-bold text-sm text-[var(--text-primary)]">{d.label}</p>
                                <p className="text-[11px] text-[var(--text-secondary)]">Último aviso: {fmt(d.last_used_at)}</p>
                            </div>
                            <button type="button" onClick={() => remove(d)} className="p-2 text-[var(--text-secondary)] hover:text-[var(--color-despesa)]" aria-label="Desligar celular"><Trash2 size={16} /></button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
