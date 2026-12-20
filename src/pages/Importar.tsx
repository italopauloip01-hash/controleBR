import { useEffect, useMemo, useRef, useState } from 'react';
import { Upload, FileUp, CheckSquare, Square, AlertTriangle, Loader2, Landmark, Mail } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { supabase } from '../utils/supabase';
import { formatCurrency } from '../utils/format';
import { buildCategoryHistory, suggestCategoryId } from '../utils/categorize';
import { parseStatement, type ImportedTx } from '../utils/statementImport';
import { fetchBankTransactions, type BankAccount, type BankTx } from '../utils/openFinance';
import { useUserPrefs } from '../utils/userPrefs';

interface Row extends ImportedTx {
    key: string;
    selected: boolean;
    duplicate: boolean;
    categoryId: string;
    externalId?: string; // id do lançamento no banco (Open Finance) ou "email:<id>"
    pendingId?: string;  // linha em pending_imports (veio do e-mail)
}

interface PendingImport {
    id: string; external_id: string; date: string; description: string; amount: number;
    type: 'expense' | 'revenue'; kind: string | null; source: string | null; suggested_selected: boolean;
}

// Importa extrato do banco (OFX ou CSV) para não lançar tudo à mão
export default function Importar() {
    const { transactions, categories, accounts, creditCards, refreshData } = useFinance();
    const { user } = useAuth();
    const { showToast } = useNotification();
    const inputRef = useRef<HTMLInputElement>(null);
    const [rows, setRows] = useState<Row[]>([]);
    const [fileName, setFileName] = useState('');
    const [destination, setDestination] = useState('');
    const [isImporting, setIsImporting] = useState(false);
    const { prefs, savePrefs } = useUserPrefs();
    const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
    const [bankTxs, setBankTxs] = useState<BankTx[]>([]);
    const [bankAccountId, setBankAccountId] = useState('');
    const [isFetchingBank, setIsFetchingBank] = useState(false);
    const [itemInput, setItemInput] = useState('');

    // Aprende com os seus lançamentos: mesmo estabelecimento/pessoa -> mesma categoria que você costuma usar
    const history = useMemo(() => buildCategoryHistory(transactions), [transactions]);
    const findCategory = (description: string, type: ImportedTx['type']) => suggestCategoryId(description, type, history, categories);

    // Avisos que chegaram pelo e-mail do banco e ainda não foram revisados
    const [pending, setPending] = useState<PendingImport[]>([]);
    const loadPending = async () => {
        const { data, error } = await supabase.from('pending_imports').select('*').eq('status', 'pending').order('date', { ascending: false });
        if (!error) setPending((data ?? []) as unknown as PendingImport[]);
    };
    useEffect(() => { loadPending(); }, []);

    const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        // Extratos de bancos brasileiros às vezes vêm em Latin-1 em vez de UTF-8
        const buffer = await file.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buffer);
        if (text.includes('�')) text = new TextDecoder('iso-8859-1').decode(buffer);

        const parsed = parseStatement(file.name, text);
        if (parsed.length === 0) {
            setRows([]);
            return showToast('Não encontrei lançamentos nesse arquivo. Use o extrato em OFX ou CSV do seu banco.', 'error');
        }

        setRows(toRows(parsed));
        setFileName(file.name);
        setBankAccountId('');
    };

    const toRows = (list: (ImportedTx & { externalId?: string; pendingId?: string; preselect?: boolean })[]): Row[] => list.map((t, i) => {
        // Já foi importado do banco antes (mesmo id) ou já existe igual (mesma data, valor e tipo)?
        const sameId = !!t.externalId && transactions.some(x => (x as { external_id?: string | null }).external_id === t.externalId);
        const duplicate = sameId || transactions.some(x => x.date === t.date && x.type === t.type && Math.abs(x.amount - t.amount) < 0.01);
        return { ...t, key: `${i}`, selected: !duplicate && t.preselect !== false, duplicate, categoryId: findCategory(t.description, t.type) };
    });

    const showPending = () => {
        setRows(toRows(pending.map(p => ({
            date: p.date, description: p.source ? `${p.description} (${p.source})` : p.description, amount: Number(p.amount), type: p.type,
            externalId: p.external_id, pendingId: p.id, preselect: p.suggested_selected,
        }))));
        setBankAccountId('');
        setFileName('');
        setDestination('');
    };
    const fromEmail = rows.some(r => r.pendingId);

    const ignoreUnselected = async () => {
        const ids = rows.filter(r => r.pendingId && !r.selected).map(r => r.pendingId!);
        if (ids.length === 0) return;
        await supabase.from('pending_imports').update({ status: 'ignored' }).in('id', ids);
        setRows(rs => rs.filter(r => !ids.includes(r.pendingId ?? '')));
        loadPending();
    };

    // Open Finance: cadastra o id da conexão do Meu Pluggy (não é senha nem chave)
    const addBankItem = async () => {
        const id = itemInput.trim();
        if (!/^[0-9a-f-]{36}$/i.test(id)) return showToast('Esse não parece o ID da conexão do Meu Pluggy.', 'error');
        await savePrefs({ bankItems: Array.from(new Set([...(prefs.bankItems ?? []), id])) });
        setItemInput('');
        showToast('Conexão do banco salva!', 'success');
    };

    const showBankAccount = (accId: string, list = bankTxs) => {
        setBankAccountId(accId);
        setRows(toRows(list.filter(t => t.accountId === accId)));
        setFileName('');
        setDestination(prefs.bankAccountMap?.[accId] ?? '');
    };

    const handleFetchBank = async () => {
        setIsFetchingBank(true);
        try {
            const { accounts: accs, transactions: txs } = await fetchBankTransactions();
            setBankAccounts(accs);
            setBankTxs(txs);
            if (accs.length > 0) showBankAccount(accs[0].id, txs);
            if (txs.length === 0) showToast('Nenhum lançamento novo nos últimos 30 dias.', 'info');
        } catch (error) {
            showToast((error as Error).message, 'error');
        } finally {
            setIsFetchingBank(false);
        }
    };

    const selected = rows.filter(r => r.selected);
    const totals = useMemo(() => ({
        expense: selected.filter(r => r.type === 'expense').reduce((s, r) => s + r.amount, 0),
        revenue: selected.filter(r => r.type === 'revenue').reduce((s, r) => s + r.amount, 0),
    }), [selected]);

    const update = (key: string, patch: Partial<Row>) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));
    const toggleAll = () => {
        const allSelected = rows.every(r => r.selected);
        setRows(rs => rs.map(r => ({ ...r, selected: !allSelected })));
    };

    const handleImport = async () => {
        if (!user) return;
        if (!destination) return showToast('Escolha de qual conta ou cartão é esse extrato.', 'error');
        if (selected.length === 0) return showToast('Nenhum lançamento selecionado.', 'error');

        const [kind, id] = destination.split(':');
        const isCard = kind === 'card';
        const payload = selected.map(r => ({
            description: r.description,
            amount: r.amount,
            date: r.date,
            type: r.type,
            category_id: r.categoryId || null,
            account_id: isCard ? null : id,
            credit_card_id: isCard ? id : null,
            payment_method: isCard ? 'cartao_credito' : null,
            is_paid: !isCard,
            is_fixed: false,
            installments: 1,
            user_id: user.id,
            external_id: r.externalId ?? null,
        }));

        setIsImporting(true);
        try {
            for (let i = 0; i < payload.length; i += 100) {
                // Do banco: se o mesmo lançamento já foi gravado antes, o banco de dados ignora (não duplica)
                const chunk = payload.slice(i, i + 100);
                const { error } = bankAccountId || fromEmail
                    ? await supabase.from('transactions').upsert(chunk, { onConflict: 'user_id,external_id', ignoreDuplicates: true })
                    : await supabase.from('transactions').insert(chunk);
                if (error) throw error;
            }
            if (bankAccountId) {
                // Lembra para qual conta/cartão do app vai essa conta do banco
                await savePrefs({ bankAccountMap: { ...(prefs.bankAccountMap ?? {}), [bankAccountId]: destination } }).catch(() => {});
                const imported = new Set(selected.map(r => r.externalId));
                setBankTxs(list => list.filter(t => !imported.has(t.externalId)));
            }
            if (fromEmail) {
                const done = selected.map(r => r.pendingId).filter(Boolean) as string[];
                await supabase.from('pending_imports').update({ status: 'imported' }).in('id', done);
                loadPending();
            }
            await refreshData();
            showToast(`${payload.length} lançamentos importados!`, 'success');
            setRows([]);
            setFileName('');
        } catch (error) {
            console.error('Error importing statement:', error);
            showToast('Erro ao importar. Nenhum lançamento a mais foi gravado depois do erro.', 'error');
        } finally {
            setIsImporting(false);
        }
    };

    const expenseCats = categories.filter(c => c.type === 'expense' || !c.type);
    const revenueCats = categories.filter(c => c.type === 'revenue' || !c.type);

    return (
        <div className="flex flex-col gap-6 pb-24 lg:pb-6">
            <div className="flex items-center gap-3">
                <div className="p-3 bg-indigo-500/10 text-indigo-500 rounded-2xl"><FileUp size={24} /></div>
                <div>
                    <h1 className="text-3xl font-black text-[var(--text-primary)] tracking-tight">Importar Extrato</h1>
                    <p className="text-sm text-[var(--text-secondary)] font-medium">Traga os lançamentos do banco em OFX ou CSV, sem digitar um por um.</p>
                </div>
            </div>

            {pending.length > 0 && (
                <button type="button" onClick={showPending} className="bg-[var(--bg-card)] border-2 border-sky-500/40 rounded-3xl p-5 flex items-center gap-3 text-left hover:bg-sky-500/5">
                    <div className="p-3 bg-sky-500/10 text-sky-500 rounded-2xl"><Mail size={22} /></div>
                    <div className="flex-1">
                        <p className="font-black text-[var(--text-primary)]">{pending.length} {pending.length === 1 ? 'lançamento chegou' : 'lançamentos chegaram'} pelo e-mail do banco</p>
                        <p className="text-xs text-[var(--text-secondary)] font-medium">Toque para revisar a categoria e gravar.</p>
                    </div>
                </button>
            )}

            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-3xl p-6 flex flex-col gap-4">
                <div className="flex items-center gap-2 text-[var(--text-primary)] font-black"><Landmark size={20} className="text-emerald-500" /> Direto do banco (Open Finance)</div>
                {(prefs.bankItems ?? []).length === 0 ? (
                    <>
                        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                            Ligue seus bancos no <strong className="text-[var(--text-primary)]">Meu Pluggy</strong> (grátis, até 5 bancos), ative o <strong className="text-[var(--text-primary)]">Acesso à API</strong> e cole aqui o ID da conexão de cada banco.
                        </p>
                        <div className="flex gap-2">
                            <input value={itemInput} onChange={e => setItemInput(e.target.value)} placeholder="ID da conexão (itemId)" className="flex-1 px-4 py-3 border-2 border-[var(--border-color)] rounded-xl bg-[var(--bg-secondary)] text-sm font-bold text-[var(--text-primary)] outline-none focus:border-emerald-500" />
                            <button type="button" onClick={addBankItem} className="px-4 rounded-xl bg-emerald-600 text-white font-black text-sm">Salvar</button>
                        </div>
                    </>
                ) : (
                    <>
                        <button type="button" onClick={handleFetchBank} disabled={isFetchingBank} className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-emerald-600 text-white font-black disabled:opacity-50">
                            {isFetchingBank ? <><Loader2 size={20} className="animate-spin" /> Buscando no banco...</> : 'Buscar lançamentos dos últimos 30 dias'}
                        </button>
                        {bankAccounts.length > 1 && (
                            <select value={bankAccountId} onChange={e => showBankAccount(e.target.value)} className="w-full px-4 py-3 border-2 border-[var(--border-color)] rounded-xl bg-[var(--bg-secondary)] text-sm font-bold text-[var(--text-primary)] outline-none">
                                {bankAccounts.map(a => <option key={a.id} value={a.id}>{a.name}{a.number ? ` (${a.number})` : ''} · {bankTxs.filter(t => t.accountId === a.id).length} lançamentos</option>)}
                            </select>
                        )}
                        <details className="text-xs text-[var(--text-secondary)]">
                            <summary className="cursor-pointer font-bold">Adicionar outro banco</summary>
                            <div className="flex gap-2 mt-2">
                                <input value={itemInput} onChange={e => setItemInput(e.target.value)} placeholder="ID da conexão (itemId)" className="flex-1 px-3 py-2 border border-[var(--border-color)] rounded-lg bg-[var(--bg-secondary)] text-[var(--text-primary)] outline-none" />
                                <button type="button" onClick={addBankItem} className="px-3 rounded-lg bg-emerald-600 text-white font-bold">Salvar</button>
                            </div>
                        </details>
                    </>
                )}
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-3xl p-6 flex flex-col gap-4">
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                    No app do seu banco, procure <strong className="text-[var(--text-primary)]">Extrato → Exportar</strong> e escolha <strong className="text-[var(--text-primary)]">OFX</strong> (Money/Quicken) ou <strong className="text-[var(--text-primary)]">CSV</strong>.
                    No Nubank: Extrato → ícone de compartilhar → "Exportar extrato" (conta) ou Fatura → "Exportar fatura" (cartão).
                </p>
                <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="flex items-center justify-center gap-2 py-4 rounded-2xl border-2 border-dashed border-indigo-500/40 text-indigo-500 font-black hover:bg-indigo-500/5"
                >
                    <Upload size={20} /> {fileName ? `Trocar arquivo (${fileName})` : 'Escolher arquivo do extrato'}
                </button>
                <input ref={inputRef} type="file" accept=".ofx,.csv,.txt,text/csv,application/x-ofx" onChange={handleFile} className="hidden" />
            </div>

            {rows.length > 0 && (
                <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-3xl p-6 flex flex-col gap-4">
                    <div className="flex flex-col md:flex-row md:items-end gap-4">
                        <div className="flex-1">
                            <label className="block text-[10px] font-black uppercase tracking-widest text-[var(--text-secondary)] mb-1.5">{bankAccountId ? 'Lançar em' : 'Esse extrato é de'}</label>
                            <select
                                value={destination}
                                onChange={e => setDestination(e.target.value)}
                                className="w-full px-4 py-3 border-2 border-[var(--border-color)] rounded-xl bg-[var(--bg-secondary)] text-sm font-bold text-[var(--text-primary)] outline-none focus:border-indigo-500"
                            >
                                <option value="">Escolha a conta ou cartão...</option>
                                <optgroup label="Contas">
                                    {accounts.map(a => <option key={a.id} value={`account:${a.id}`}>{a.name}</option>)}
                                </optgroup>
                                {creditCards.length > 0 && (
                                    <optgroup label="Cartões de crédito">
                                        {creditCards.map(c => <option key={c.id} value={`card:${c.id}`}>{c.name}</option>)}
                                    </optgroup>
                                )}
                            </select>
                        </div>
                        <div className="text-sm text-[var(--text-secondary)] font-medium">
                            {selected.length} de {rows.length} selecionados ·{' '}
                            <span className="text-[var(--color-despesa)] font-bold">-{formatCurrency(totals.expense)}</span>{' '}
                            <span className="text-[var(--color-receita)] font-bold">+{formatCurrency(totals.revenue)}</span>
                        </div>
                    </div>

                    {rows.some(r => r.duplicate) && (
                        <p className="text-xs text-amber-500 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 flex items-start gap-2">
                            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                            Os lançamentos marcados como "já existe" têm a mesma data e valor de algo que você já lançou. Eles vêm desmarcados para não duplicar.
                        </p>
                    )}

                    {fromEmail && rows.some(r => !r.selected) && (
                        <button type="button" onClick={ignoreUnselected} className="self-start text-xs font-bold text-[var(--text-secondary)] underline">
                            Descartar os desmarcados (não aparecem mais)
                        </button>
                    )}

                    <button type="button" onClick={toggleAll} className="self-start flex items-center gap-2 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                        {rows.every(r => r.selected) ? <CheckSquare size={16} /> : <Square size={16} />} Marcar / desmarcar todos
                    </button>

                    <div className="flex flex-col divide-y divide-[var(--border-color)] max-h-[60vh] overflow-y-auto -mx-2">
                        {rows.map(r => (
                            <div key={r.key} className={`flex items-center gap-3 px-2 py-3 ${r.selected ? '' : 'opacity-50'}`}>
                                <button type="button" onClick={() => update(r.key, { selected: !r.selected })} className="text-indigo-500 shrink-0">
                                    {r.selected ? <CheckSquare size={20} /> : <Square size={20} />}
                                </button>
                                <div className="flex-1 min-w-0">
                                    <p className="font-bold text-sm text-[var(--text-primary)] truncate">{r.description}</p>
                                    <div className="flex flex-wrap items-center gap-2 mt-1">
                                        <span className="text-[11px] text-[var(--text-secondary)] font-medium">{r.date.split('-').reverse().join('/')}</span>
                                        {r.duplicate && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-500">já existe</span>}
                                        <select
                                            value={r.categoryId}
                                            onChange={e => update(r.key, { categoryId: e.target.value })}
                                            className="text-[11px] font-bold px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] outline-none max-w-[170px]"
                                        >
                                            <option value="">Sem categoria</option>
                                            {(r.type === 'expense' ? expenseCats : revenueCats).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        </select>
                                    </div>
                                </div>
                                <span className={`font-black text-sm whitespace-nowrap ${r.type === 'expense' ? 'text-[var(--text-primary)]' : 'text-[var(--color-receita)]'}`}>
                                    {r.type === 'expense' ? '-' : '+'}{formatCurrency(r.amount)}
                                </span>
                            </div>
                        ))}
                    </div>

                    <button
                        type="button"
                        onClick={handleImport}
                        disabled={isImporting || selected.length === 0}
                        className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-black text-lg flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {isImporting ? <><Loader2 size={20} className="animate-spin" /> Importando...</> : `Importar ${selected.length} lançamentos`}
                    </button>
                </div>
            )}
        </div>
    );
}
