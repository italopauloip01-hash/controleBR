// Lê os e-mails de aviso do banco/cartão e transforma em lançamento.
// Código puro (sem Deno nem navegador) para dar para testar em qualquer lugar.
// Bancos cobertos hoje: Nubank (Pix enviado e recebido) e PicPay (pagamento da fatura do PicPay Card).
// Há também uma regra genérica para "compra aprovada" de cartão, caso o banco mande esse e-mail.

export interface BankEmail { id: string; from: string; subject: string; date: string; body: string }
export interface ParsedEmailTx {
    externalId: string;          // "email:<id do Gmail>", para nunca entrar duas vezes
    date: string;                // AAAA-MM-DD
    description: string;
    amount: number;              // sempre positivo
    type: 'expense' | 'revenue';
    kind: 'pix_out' | 'pix_in' | 'card_purchase' | 'bill_payment';
    source: string;              // "Nubank", "Nubank PJ", "PicPay"...
    selected: boolean;           // vem marcado na revisão? (pagamento de fatura vem desmarcado)
}

const MONTHS: Record<string, string> = { JAN: '01', FEV: '02', MAR: '03', ABR: '04', MAI: '05', JUN: '06', JUL: '07', AGO: '08', SET: '09', OUT: '10', NOV: '11', DEZ: '12' };

const clean = (s: string) => s.replace(/[*|_]/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

/** "R$ 1.234,56" -> 1234.56 */
export function brl(raw: string): number {
    const n = parseFloat(raw.replace(/[^\d,]/g, '').replace(',', '.'));
    return isNaN(n) ? NaN : n;
}

/** Data do lançamento: "18 DEZ às 17:51" no corpo; se não tiver, a data do e-mail (horário de Brasília). */
function txDate(body: string, emailDate: string): string {
    const d = new Date(emailDate);
    const local = isNaN(d.getTime()) ? null : new Date(d.getTime() - 3 * 3600000); // UTC-3
    const m = body.match(/\b(\d{1,2})\s+(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\b/i);
    if (m && local) {
        let year = local.getUTCFullYear();
        const month = MONTHS[m[2].toUpperCase()];
        if (month === '12' && local.getUTCMonth() === 0) year -= 1; // e-mail de janeiro falando de dezembro
        return `${year}-${month}-${m[1].padStart(2, '0')}`;
    }
    return local ? local.toISOString().slice(0, 10) : '';
}

const firstAmount = (text: string) => {
    const m = text.match(/R\$\s*([\d.]+,\d{2})/);
    return m ? brl(m[1]) : NaN;
};

export function parseBankEmail(email: BankEmail): ParsedEmailTx | null {
    // "Nubank <todomundo@nubank.com.br>" -> "todomundo@nubank.com.br"
    const from = (email.from.match(/<([^>]+)>/)?.[1] ?? email.from).toLowerCase().trim();
    const subject = clean(email.subject);
    const body = clean(email.body);
    const base = { externalId: `email:${email.id}`, date: txDate(body, email.date) };
    const done = (t: Omit<ParsedEmailTx, 'externalId' | 'date'>): ParsedEmailTx | null =>
        base.date && t.amount > 0 && isFinite(t.amount) ? { ...base, ...t } : null;

    // Propaganda do banco nunca vira lançamento, mesmo que fale em "compra" ou valores
    if (/marketing|novidades|comunicacao|news|promo/.test(from)) return null;

    // Avisos que NÃO são lançamento (falha, agendamento, boleto emitido, fatura fechada, propaganda)
    if (/falha|nao p[oô]de|não p[oô]de|agendad|boleto emitido|fatura .*fechada|fatura est[aá] fechada|cancelad/i.test(subject)) return null;

    if (from.endsWith('nubank.com.br') && !from.includes('novidades')) {
        const source = /nu empresas|\d{2}\.\d{3}\.\d{3} /i.test(body) ? 'Nubank PJ' : 'Nubank';
        // Pix / transferência enviada
        let m = body.match(/transfer[eê]ncia para (.+?) foi realizada/i);
        if (m || /transfer[eê]ncia realizada/i.test(subject)) {
            const amount = brl(body.match(/Valor enviado\s*R\$\s*([\d.]+,\d{2})/i)?.[1] ?? '') || firstAmount(body);
            return done({ description: `Pix para ${titleCase(clean(m?.[1] ?? 'destinatário'))}`, amount, type: 'expense', kind: 'pix_out', source, selected: true });
        }
        // Pix / transferência recebida
        m = body.match(/transfer[eê]ncia pelo Pix de (.+?) e o valor/i);
        if (m || /recebeu uma transfer[eê]ncia/i.test(subject)) {
            const amount = brl(body.match(/Valor recebido\s*R\$\s*([\d.]+,\d{2})/i)?.[1] ?? '') || firstAmount(body);
            return done({ description: `Pix de ${titleCase(clean(m?.[1] ?? 'remetente'))}`, amount, type: 'revenue', kind: 'pix_in', source, selected: true });
        }
    }

    if (from.endsWith('picpay.com') && !/marketing|comunicacao/.test(from)) {
        // Pagamento da fatura: é transferência entre contas, não gasto novo (os gastos já estão nas compras)
        const m = body.match(/recebemos o pagamento de R\$\s*([\d.]+,\d{2}) da sua fatura/i);
        if (m) return done({ description: 'Pagamento fatura PicPay Card', amount: brl(m[1]), type: 'expense', kind: 'bill_payment', source: 'PicPay', selected: false });
    }

    // Regra genérica de compra no cartão: "Compra aprovada ... R$ 45,90 ... em MERCADO X"
    if (/compra (aprovada|realizada)|compra no cart[aã]o/i.test(`${subject} ${body}`)) {
        const amount = firstAmount(body);
        const where = body.match(/\b(?:em|no estabelecimento|local:?)\s+([A-Z0-9][A-Z0-9 .&*'-]{2,40}?)(?=\s+(?:no dia|em \d|às|as \d|foi|R\$|valor|\d{2}\/)|[.,]|$)/)?.[1];
        const source = from.includes('picpay') ? 'PicPay' : from.includes('nubank') ? 'Nubank' : from.split('@')[1] ?? 'cartão';
        return done({ description: where ? titleCase(clean(where)) : 'Compra no cartão', amount, type: 'expense', kind: 'card_purchase', source, selected: true });
    }

    return null;
}
