import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Wrench, X, PlusCircle, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useUserPrefs } from '../utils/userPrefs';
import { maintenanceStatus } from '../utils/maintenance';
import { formatCurrency, todayLocalISO } from '../utils/format';
import ExpenseForm from './ExpenseForm';

// Carro animado da página Veículos: o carro chega andando, e cada peça é clicável.
// Ao tocar numa peça ela fica verde e mostra o que já foi feito nela (gastos e lembretes por KM).

type PartId = 'pneus' | 'freios' | 'motor' | 'bateria' | 'eletrica' | 'suspensao' | 'ar' | 'lataria' | 'escapamento';

interface PartDef { id: PartId; label: string; service: string; keywords: string[] }

const PARTS: PartDef[] = [
    { id: 'pneus', label: 'Pneus', service: 'Pneus', keywords: ['pneu', 'rodizio', 'alinhamento', 'balanceamento', 'calibra', 'borracharia'] },
    { id: 'freios', label: 'Freios', service: 'Freios', keywords: ['freio', 'pastilha', 'disco', 'lona'] },
    { id: 'motor', label: 'Motor e óleo', service: 'Troca de óleo', keywords: ['oleo', 'motor', 'filtro', 'correia', 'vela', 'radiador', 'arrefec', 'injecao', 'cabecote', 'embreagem'] },
    { id: 'bateria', label: 'Bateria', service: 'Bateria', keywords: ['bateria'] },
    { id: 'eletrica', label: 'Faróis e elétrica', service: 'Elétrica', keywords: ['farol', 'lampada', 'eletric', 'fusivel', 'alternador', 'motor de arranque', 'som'] },
    { id: 'suspensao', label: 'Suspensão', service: 'Suspensão', keywords: ['suspens', 'amortecedor', 'mola', 'bandeja', 'pivo', 'bucha', 'barra'] },
    { id: 'ar', label: 'Ar-condicionado', service: 'Ar-condicionado', keywords: ['ar condicionado', 'ar-condicionado', 'climatiz', 'compressor', 'higieniz', 'filtro de cabine'] },
    { id: 'lataria', label: 'Lataria e vidros', service: 'Lataria', keywords: ['lataria', 'pintura', 'funilaria', 'polimento', 'lavagem', 'lava jato', 'lavar', 'vidro', 'parabrisa', 'para-brisa', 'retrovisor'] },
    { id: 'escapamento', label: 'Escapamento', service: 'Escapamento', keywords: ['escapamento', 'silencioso', 'catalis'] },
];

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const matches = (text: string, p: PartDef) => { const t = norm(text); return p.keywords.some(k => t.includes(norm(k))); };

type Level = 'none' | 'ok' | 'soon' | 'due';
const LEVEL = {
    none: { fill: 'var(--bg-secondary)', dot: '#64748b', label: 'Sem registro' },
    ok: { fill: 'rgba(34,197,94,0.18)', dot: '#22c55e', label: 'Em dia' },
    soon: { fill: 'rgba(245,158,11,0.22)', dot: '#f59e0b', label: 'Perto de trocar' },
    due: { fill: 'rgba(244,63,94,0.25)', dot: '#f43f5e', label: 'Vencida' },
};
const SELECTED_FILL = 'rgba(34,197,94,0.55)';
const SELECTED_STROKE = '#22c55e';

interface CarPartsProps { vehicleId: string; vehicleName: string; currentKm: number }

export default function CarParts({ vehicleId, vehicleName, currentKm }: CarPartsProps) {
    const { transactions, vehicles, categories } = useFinance();
    const { prefs } = useUserPrefs();
    const [selected, setSelected] = useState<PartId | null>(null);
    const [recording, setRecording] = useState<PartDef | null>(null);

    // Gastos do carro (sem abastecimento), por peça
    const byPart = useMemo(() => {
        const onlyOne = vehicles.length === 1;
        const carTx = transactions.filter(t => t.type === 'expense' && !(t.liters && t.liters > 0) &&
            (t.vehicle_id === vehicleId || (onlyOne && !t.vehicle_id && PARTS.some(p => matches(t.description, p)))));
        const out = {} as Record<PartId, typeof carTx>;
        for (const p of PARTS) out[p.id] = carTx.filter(t => matches(t.description, p)).sort((a, b) => b.date.localeCompare(a.date));
        return out;
    }, [transactions, vehicles.length, vehicleId]);

    const remindersByPart = useMemo(() => {
        const list = (prefs.maintenance || []).filter(m => m.vehicleId === vehicleId).map(m => maintenanceStatus(m, currentKm));
        const out = {} as Record<PartId, ReturnType<typeof maintenanceStatus>[]>;
        for (const p of PARTS) out[p.id] = list.filter(m => matches(m.name, p));
        return out;
    }, [prefs.maintenance, vehicleId, currentKm]);

    const levelOf = (id: PartId): Level => {
        const rs = remindersByPart[id];
        if (rs.some(r => r.level === 'due')) return 'due';
        if (rs.some(r => r.level === 'soon')) return 'soon';
        if (rs.length > 0 || byPart[id].length > 0) return 'ok';
        return 'none';
    };

    const partProps = (id: PartId) => {
        const isSel = selected === id;
        return {
            className: `car-part ${isSel ? 'is-selected' : ''}`,
            fill: isSel ? SELECTED_FILL : LEVEL[levelOf(id)].fill,
            stroke: isSel ? SELECTED_STROKE : 'var(--text-secondary)',
            strokeWidth: isSel ? 3 : 1.5,
            onClick: () => setSelected(s => (s === id ? null : id)),
            role: 'button',
            'aria-label': PARTS.find(p => p.id === id)!.label,
        } as const;
    };

    const part = PARTS.find(p => p.id === selected) || null;
    const transportCategory = categories.find(c => norm(c.name) === 'transporte' && (c.type === 'expense' || !c.type));

    const wheel = (cx: number) => (
        <g key={cx}>
            <g className="car-wheel-spin">
                <circle cx={cx} cy={200} r={38} {...partProps('pneus')} />
                <circle cx={cx} cy={200} r={22} {...partProps('freios')} />
                {[0, 60, 120].map(a => (
                    <line key={a} x1={cx - 20 * Math.cos(a * Math.PI / 180)} y1={200 - 20 * Math.sin(a * Math.PI / 180)}
                        x2={cx + 20 * Math.cos(a * Math.PI / 180)} y2={200 + 20 * Math.sin(a * Math.PI / 180)}
                        stroke="var(--text-secondary)" strokeWidth={2} pointerEvents="none" />
                ))}
                <circle cx={cx} cy={200} r={5} fill="var(--text-secondary)" pointerEvents="none" />
            </g>
        </g>
    );

    return (
        <div className="card-soft p-5 md:p-6 overflow-hidden">
            <div className="flex items-center justify-between gap-3 mb-2">
                <div>
                    <h3 className="font-black text-[var(--text-primary)] text-lg flex items-center gap-2"><Wrench size={18} className="text-[var(--accent)]" /> Revisão do {vehicleName}</h3>
                    <p className="text-xs text-[var(--text-secondary)]">Toque numa peça para ver o que já foi feito nela.{currentKm > 0 && ` Odômetro: ${currentKm.toLocaleString('pt-BR')} km.`}</p>
                </div>
            </div>

            {/* O carro */}
            <div className="relative w-full" key={vehicleId}>
                <svg viewBox="0 0 640 260" className="w-full h-auto select-none" role="img" aria-label={`Desenho do ${vehicleName}`}>
                    <line x1="0" y1="240" x2="640" y2="240" stroke="var(--border-color)" strokeWidth="3" />
                    <line className="road-line" x1="0" y1="252" x2="640" y2="252" stroke="var(--border-color)" strokeWidth="3" strokeDasharray="30 50" />
                    <g className="car-drive">
                        <g className="car-body-bounce">
                            {/* Lataria */}
                            <path d="M40 196 L40 160 Q42 140 70 134 L170 120 L235 72 Q250 62 275 62 L420 62 Q445 62 462 76 L522 124 L588 136 Q612 142 614 166 L614 196 Z" {...partProps('lataria')} />
                            {/* Vidros = cabine com ar-condicionado */}
                            <path d="M252 80 Q262 72 278 72 L338 72 L338 122 L196 122 Z" {...partProps('ar')} />
                            <path d="M352 72 L418 72 Q436 72 450 84 L498 122 L352 122 Z" {...partProps('ar')} />
                            {/* Capô / motor (frente à direita) */}
                            <path d="M498 124 L588 138 Q606 144 608 162 L608 170 L500 170 Z" {...partProps('motor')} />
                            {/* Bateria no cofre */}
                            <rect x="512" y="140" width="34" height="22" rx="4" {...partProps('bateria')} />
                            <text x="529" y="155" textAnchor="middle" fontSize="11" fontWeight="800" fill="var(--text-primary)" pointerEvents="none">+ −</text>
                            {/* Farol */}
                            <path d="M592 148 Q610 150 612 166 L590 166 Z" {...partProps('eletrica')} />
                            {/* Lanterna traseira (também elétrica) */}
                            <rect x="42" y="150" width="14" height="18" rx="3" {...partProps('eletrica')} />
                            {/* Suspensão (molas acima das rodas) */}
                            <path d="M150 150 l10 -6 l10 6 l10 -6 l10 6 l10 -6 l10 6" {...partProps('suspensao')} fill="none" />
                            <path d="M454 150 l10 -6 l10 6 l10 -6 l10 6 l10 -6 l10 6" {...partProps('suspensao')} fill="none" />
                            {/* Escapamento */}
                            <rect x="36" y="200" width="46" height="9" rx="4.5" {...partProps('escapamento')} />
                            {/* Maçaneta e linha da porta (decorativo) */}
                            <line x1="345" y1="122" x2="345" y2="190" stroke="var(--text-secondary)" strokeWidth="1.5" opacity=".5" pointerEvents="none" />
                            <rect x="300" y="132" width="22" height="5" rx="2.5" fill="var(--text-secondary)" opacity=".6" pointerEvents="none" />
                            <rect x="372" y="132" width="22" height="5" rx="2.5" fill="var(--text-secondary)" opacity=".6" pointerEvents="none" />
                        </g>
                        {wheel(180)}
                        {wheel(484)}
                    </g>
                </svg>
            </div>

            {/* Peças em chips (mais fácil de tocar no celular) */}
            <div className="flex flex-wrap gap-2 mt-3">
                {PARTS.map(p => {
                    const lvl = levelOf(p.id);
                    const isSel = selected === p.id;
                    return (
                        <button key={p.id} type="button" onClick={() => setSelected(s => (s === p.id ? null : p.id))}
                            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border transition-all ${isSel ? 'bg-emerald-500 text-white border-emerald-500 shadow-md shadow-emerald-500/30' : 'bg-[var(--bg-secondary)] text-[var(--text-primary)] border-[var(--border-color)]'}`}>
                            <span className="w-2 h-2 rounded-full car-part-dot" style={{ background: isSel ? '#fff' : LEVEL[lvl].dot }} />
                            {p.label}
                        </button>
                    );
                })}
            </div>

            {/* Detalhe da peça escolhida */}
            {part && (
                <div className="mt-4 rounded-2xl border-2 border-emerald-500/60 p-4 rise-in">
                    <div className="flex items-start justify-between gap-3 mb-3">
                        <div>
                            <p className="font-black text-[var(--text-primary)] text-base">{part.label}</p>
                            <p className="text-xs font-bold" style={{ color: LEVEL[levelOf(part.id)].dot }}>{LEVEL[levelOf(part.id)].label}</p>
                        </div>
                        <button type="button" onClick={() => setRecording(part)} className="btn-accent !py-2 !px-3 !text-xs"><PlusCircle size={14} /> Registrar serviço</button>
                    </div>

                    {remindersByPart[part.id].map(r => (
                        <div key={r.id} className="flex items-center gap-2 text-xs mb-2 p-2.5 rounded-xl bg-[var(--bg-secondary)]">
                            {r.level === 'due' ? <AlertTriangle size={14} className="text-rose-500" /> : r.level === 'soon' ? <Clock size={14} className="text-amber-500" /> : <CheckCircle2 size={14} className="text-emerald-500" />}
                            <span className="font-bold text-[var(--text-primary)]">{r.name}</span>
                            <span className="text-[var(--text-secondary)] ml-auto">{r.remainingKm > 0 ? `faltam ${r.remainingKm.toLocaleString('pt-BR')} km` : `passou ${Math.abs(r.remainingKm).toLocaleString('pt-BR')} km`}</span>
                        </div>
                    ))}

                    {byPart[part.id].length > 0 ? (
                        <div className="flex flex-col divide-y divide-[var(--border-color)]">
                            {byPart[part.id].slice(0, 8).map(t => (
                                <div key={t.id} className="flex items-center justify-between py-2.5 gap-3">
                                    <div className="min-w-0">
                                        <p className="font-bold text-sm text-[var(--text-primary)] truncate">{t.description}</p>
                                        <p className="text-[11px] text-[var(--text-secondary)]">{t.date.split('-').reverse().join('/')}{t.mileage ? ` · ${Number(t.mileage).toLocaleString('pt-BR')} km` : ''}</p>
                                    </div>
                                    <p className="font-black text-sm tabular text-[var(--text-primary)] whitespace-nowrap">{formatCurrency(t.amount)}</p>
                                </div>
                            ))}
                        </div>
                    ) : remindersByPart[part.id].length === 0 && (
                        <p className="text-xs text-[var(--text-secondary)]">Nada registrado nessa peça ainda. Toque em "Registrar serviço" quando fizer algo nela.</p>
                    )}
                </div>
            )}

            {recording && createPortal(
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))]" onMouseDown={() => setRecording(null)}>
                    <div className="bg-[var(--bg-color)] rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col relative border border-[var(--border-color)]" onMouseDown={e => e.stopPropagation()}>
                        <div className="flex justify-end p-2 pb-0 shrink-0">
                            <button type="button" onClick={() => setRecording(null)} className="p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] rounded-full" aria-label="Fechar"><X size={20} /></button>
                        </div>
                        <div className="overflow-y-auto p-1 pb-4">
                            <ExpenseForm
                                initialData={{
                                    description: `${recording.service} - ${vehicleName}`,
                                    type: 'expense',
                                    installments: 1,
                                    vehicle_id: vehicleId,
                                    date: todayLocalISO(),
                                    mileage: currentKm || null,
                                    category_id: transportCategory?.id || '',
                                }}
                                onSuccess={() => setRecording(null)}
                            />
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
}
