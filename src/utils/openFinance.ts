// Open Finance pelo Meu Pluggy: a chamada passa pela Edge Function "pluggy-sync" no Supabase,
// que guarda a chave do Pluggy. O app nunca vê essa chave.
import { supabase } from './supabase';
import type { ImportedTx } from './statementImport';

export interface BankAccount {
    id: string;
    name: string;
    number?: string;
    type: 'BANK' | 'CREDIT' | string;
    balance?: number;
}

export interface BankTx extends ImportedTx {
    externalId: string;
    accountId: string;
}

export async function fetchBankTransactions(from?: string): Promise<{ accounts: BankAccount[]; transactions: BankTx[] }> {
    const { data, error } = await supabase.functions.invoke('pluggy-sync', { body: { from } });
    if (error) {
        // A função devolve a mensagem em português no corpo
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(body?.error || 'Não consegui buscar os lançamentos do banco.');
    }
    return { accounts: data.accounts ?? [], transactions: data.transactions ?? [] };
}
