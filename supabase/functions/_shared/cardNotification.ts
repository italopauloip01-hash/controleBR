// Lê o texto de uma notificação do celular (app do banco/cartão) e transforma em lançamento.
// Código puro, sem Deno nem navegador, para dar para testar em qualquer lugar.
// Feito para os avisos de compra aprovada, Pix enviado e Pix recebido do Nubank, PicPay, Inter, C6,
// Itaú, Bradesco, Santander, Caixa, BB e Mercado Pago. Formatos novos caem na regra genérica.

export interface PhoneNotification {
    app?: string;      // nome ou pacote do app (ex.: "PicPay", "com.nu.production")
    title?: string;    // título da notificação
    text?: string;     // texto da notificação
    postedAt?: string; // quando chegou (ISO); se faltar, usa a hora em que o servidor recebeu
}

export interface ParsedNotificationTx {
    date: string;                 // AAAA-MM-DD (horário de Brasília)
    description: string;
    amount: number;               // sempre positivo
    type: 'expense' | 'revenue';
    kind: 'card_purchase' | 'pix_out' | 'pix_in' | 'debit_purchase';
    source: string;               // nome do banco/app
}

const SOURCES: [RegExp, string][] = [
    [/nubank|com\.nu\b|\bnu\b/i, 'Nubank'],
    [/picpay/i, 'PicPay'],
    [/inter\b|br\.com\.intermedium/i, 'Inter'],
    [/\bc6\b|c6bank/i, 'C6 Bank'],
    [/mercado ?pago|mercadopago/i, 'Mercado Pago'],
    [/ita[uú]/i, 'Itaú'],
    [/bradesco/i, 'Bradesco'],
    [/santander/i, 'Santander'],
    [/caixa/i, 'Caixa'],
    [/banco do brasil|\bbb\b|br\.com\.bb/i, 'Banco do Brasil'],
    [/neon/i, 'Neon'],
    [/will ?bank/i, 'Will Bank'],
];

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

/** "R$ 1.234,56" / "R$1234,56" / "R$ 12.50" -> número */
export function brlAmount(raw: string): number {
    let s = raw.replace(/[^\d.,]/g, '');
    if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    else s = s.replace(/,/g, '');
    const n = parseFloat(s);
    return isNaN(n) ? NaN : n;
}

function localDate(iso?: string): string {
    const d = iso ? new Date(iso) : new Date();
    const t = isNaN(d.getTime()) ? new Date() : d;
    return new Date(t.getTime() - 3 * 3600000).toISOString().slice(0, 10); // UTC-3
}

// Corta o nome do estabelecimento antes de "no cartão final", "às 12:30", "dia 10/12", "foi aprovada", etc.
function merchantFrom(text: string): string | null {
    const m = text.match(/\b(?:em|no estabelecimento|na loja|local:?)\s+(.+?)(?=\s+(?:para (?:o |a )?(?:seu |sua )?cart[aã]o|no (?:seu )?cart[aã]o|com (?:o )?(?:seu )?cart[aã]o|cart[aã]o final|final \d|às|as \d|dia \d|em \d{1,2}\/|foi (?:aprovad|realizad)|está aprovad|aprovad|via|pelo|pela|\(|- ?saldo|saldo)|[.!,;]|$)/i);
    // Formato "R$ 89,90 - IFOOD *RESTAURANTE"
    const dash = text.match(/R\$\s*[\d.,]+\s+-\s+([^-]+?)(?:\s+-\s+|[.!;]|$)/)?.[1];
    const name = (m?.[1] ?? dash) && clean((m?.[1] ?? dash)!).replace(/\s*\*+\s*/g, ' ').trim();
    if (!name || name.length < 2 || /^R\$/.test(name) || /^\d+$/.test(name)) return null;
    return titleCase(name.slice(0, 60));
}

export function parseCardNotification(n: PhoneNotification): ParsedNotificationTx | null {
    const title = clean(n.title ?? '');
    const text = clean(n.text ?? '');
    const all = `${title} ${text}`;
    if (!/R\$\s*\d/.test(all)) return null; // sem valor não é lançamento

    // Não são lançamentos: propaganda, fatura, limite, agendamento, falha, estorno pendente, código de segurança
    if (/oferta|promo|cashback dispon|ganhe|aproveite|limite (?:dispon|liberad|aumentad)|fatura (?:fechad|dispon|vence|est[aá])|vencimento|agendad|falh|n[aã]o (?:foi|p[oô]de)|recusad|negad|c[oó]digo|token|investimento rendeu|rendeu|boleto (?:emitido|dispon)/i.test(all)) return null;

    const amountMatch = all.match(/R\$\s*([\d.]+(?:,\d{1,2})?)/);
    const amount = amountMatch ? brlAmount(amountMatch[1]) : NaN;
    if (!isFinite(amount) || amount <= 0) return null;

    const source = SOURCES.find(([re]) => re.test(`${n.app ?? ''} ${title}`))?.[1] ?? (n.app ? clean(n.app).slice(0, 30) : 'Celular');
    const date = localDate(n.postedAt);

    // Pix / transferência recebida
    if (/(?:recebeu|recebido|recebida|caiu|chegou).{0,40}(?:pix|transfer[eê]ncia|R\$)|pix recebido|transfer[eê]ncia recebida/i.test(all)) {
        const who = all.match(/\bde\s+([A-ZÀ-Ú][\wÀ-ú.' -]{2,50}?)(?=\s+(?:na|no|para|via|às|as \d|em \d)|[.!,;]|$)/)?.[1];
        return { date, amount, type: 'revenue', kind: 'pix_in', source, description: who ? `Pix de ${titleCase(clean(who))}` : 'Pix recebido' };
    }

    // Pix / transferência enviada ou pagamento por Pix
    if (/pix (?:enviado|realizado|feito)|transfer[eê]ncia (?:enviada|realizada)|voc[eê] (?:enviou|transferiu|pagou).{0,30}pix|pagamento (?:via |por )?pix/i.test(all)) {
        const who = all.match(/\bpara\s+([A-ZÀ-Ú][\wÀ-ú.' -]{2,50}?)(?=\s+(?:foi|com|via|às|as \d|em \d|pelo|pela)|[.!,;]|$)/)?.[1];
        return { date, amount, type: 'expense', kind: 'pix_out', source, description: who ? `Pix para ${titleCase(clean(who))}` : 'Pix enviado' };
    }

    // Compra no cartão (crédito ou débito)
    if (/compra|aprovad|transa[cç][aã]o|gasto|cart[aã]o/i.test(all)) {
        const isDebit = /d[eé]bito/i.test(all) && !/cr[eé]dito/i.test(all);
        const where = merchantFrom(text) ?? merchantFrom(all);
        return {
            date, amount, type: 'expense', kind: isDebit ? 'debit_purchase' : 'card_purchase', source,
            description: where ?? `Compra no cartão ${source}`,
        };
    }

    return null;
}

/** Identificador estável para não gravar o mesmo aviso duas vezes (o Android às vezes repete a notificação). */
export async function notificationId(n: PhoneNotification, parsed: ParsedNotificationTx): Promise<string> {
    // Mesma compra repetida em até 10 minutos vira um só lançamento
    const t = n.postedAt ? new Date(n.postedAt).getTime() : Date.now();
    const bucket = Math.floor((isNaN(t) ? Date.now() : t) / 600000);
    const key = `${parsed.source}|${parsed.amount.toFixed(2)}|${parsed.description.toLowerCase()}|${bucket}`;
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return 'notif:' + Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}
