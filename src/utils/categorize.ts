// Classificação automática de lançamentos por categoria.
// 1º aprende com você: se já existe lançamento parecido (mesmo estabelecimento ou mesma pessoa do Pix),
//    usa a categoria que você mais escolheu para ele.
// 2º se for novo, procura palavras-chave (mercado, posto, farmácia...) na descrição.
// Sempre é só uma sugestão: na tela de revisão você pode trocar antes de gravar.
import { EXPENSE_CATEGORY_MAP, INCOME_CATEGORY_MAP } from './categoriesMap';

export type TxType = 'expense' | 'revenue';
interface HistoryTx { description: string; type: string; category_id: string | null }
interface Category { id: string; name: string; type: string | null }

const STOP = new Set(['pix', 'para', 'de', 'do', 'da', 'dos', 'das', 'transferencia', 'enviada', 'enviado', 'recebida', 'recebido',
    'compra', 'pagamento', 'pag', 'cartao', 'credito', 'debito', 'no', 'na', 'em', 'com', 'ltda', 'me', 'eireli', 'sa', 'epp', 'mei']);

export const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** "PIX ENVIADO - MERCADO BOM PRECO 1234" -> "mercado bom preco": o que identifica o estabelecimento/pessoa */
export function merchantKey(description: string): string {
    return normalize(description).split(' ')
        .filter(w => w.length > 1 && !STOP.has(w) && !/\d/.test(w))
        .slice(0, 3).join(' ');
}

const keywordCache = new Map<string, RegExp>();
const hasWord = (text: string, keyword: string) => {
    const k = normalize(keyword);
    if (!k) return false;
    let re = keywordCache.get(k);
    // Palavra inteira: "bar" não casa com "barbearia", "dia" não casa com "diaria"
    if (!re) { re = new RegExp(`(^| )${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`); keywordCache.set(k, re); }
    return re.test(text);
};

export function keywordCategoryName(description: string, type: TxType): string | null {
    const text = normalize(description);
    const map = type === 'expense' ? EXPENSE_CATEGORY_MAP : INCOME_CATEGORY_MAP;
    // A palavra-chave mais longa ganha ("seguro auto" antes de "auto", "pao de acucar" antes de "pao")
    let best: { name: string; len: number } | null = null;
    for (const [name, keywords] of Object.entries(map)) {
        for (const k of keywords) {
            if (hasWord(text, k) && (!best || k.length > best.len)) best = { name, len: k.length };
        }
    }
    return best?.name ?? null;
}

/** Monta, a partir dos seus lançamentos, "estabelecimento -> categoria mais usada". */
export function buildCategoryHistory(transactions: HistoryTx[]) {
    const counts = new Map<string, Map<string, number>>();
    for (const t of transactions) {
        if (!t.category_id) continue;
        const key = `${t.type}|${merchantKey(t.description)}`;
        if (key.endsWith('|')) continue;
        const m = counts.get(key) ?? new Map<string, number>();
        m.set(t.category_id, (m.get(t.category_id) ?? 0) + 1);
        counts.set(key, m);
    }
    const best = new Map<string, string>();
    for (const [key, m] of counts) best.set(key, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]);
    return best;
}

export function suggestCategoryId(description: string, type: TxType, history: Map<string, string>, categories: Category[]): string {
    const learned = history.get(`${type}|${merchantKey(description)}`);
    if (learned && categories.some(c => c.id === learned)) return learned;

    const name = keywordCategoryName(description, type) ?? 'Outros';
    const match = (n: string) => categories.find(c => normalize(c.name) === normalize(n) && (c.type === type || !c.type));
    return match(name)?.id ?? match('Outros')?.id ?? '';
}
