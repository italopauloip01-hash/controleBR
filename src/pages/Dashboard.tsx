import { useMemo, useEffect, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { useGamification } from '../context/GamificationContext';
import { useAuth } from '../context/AuthContext';
import { startOfMonth, endOfMonth, isWithinInterval, setMonth, setYear } from 'date-fns';
import { Wallet, TrendingUp, TrendingDown, Zap, Sun, Moon, Sunrise, PieChart as PieChartIcon, Clock, Gauge, CreditCard, Smartphone, ArrowUpRight, ArrowDownRight, ChevronRight, PiggyBank } from 'lucide-react';
import { supabase } from '../utils/supabase';
import PeriodFilter from '../components/PeriodFilter';
import BudgetCard from '../components/BudgetCard';
import MaintenanceAlerts from '../components/MaintenanceAlerts';
import { PieChart as RechartsPieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import { formatCurrency, parseDateLocal, todayLocalISO } from '../utils/format';
import { Link } from 'react-router-dom';

export default function Dashboard() {
    const { transactions, accounts, categoryMap, isLoading,selectedMonth, selectedYear, refreshData } = useFinance();
    const { level, rankName, progressPercentage, currentXP, xpForNextLevel } = useGamification();
    const { user } = useAuth();

    useEffect(() => {
        refreshData();
    }, []);

    const totalBalance = useMemo(() => accounts.reduce((acc, account) => acc + account.balance, 0), [accounts]);

    const { currentMonthEnd, currentMonthTransactions } = useMemo(() => {
        const date = setYear(setMonth(new Date(), selectedMonth), selectedYear);
        const start = startOfMonth(date);
        const end = endOfMonth(date);
        
        const currentTxs = (transactions || []).filter(t => {
            if (!t || !t.date) return false;
            const tDate = parseDateLocal(t.date);
            if (isNaN(tDate.getTime())) return false;
            return isWithinInterval(tDate, { start, end });
        });
        
        return { currentMonthEnd: end, currentMonthTransactions: currentTxs };
    }, [selectedMonth, selectedYear, transactions]);

    const { monthlyIncome, monthlyExpense } = useMemo(() => {
        let income = 0;
        let expense = 0;
        currentMonthTransactions.forEach(t => {
            if (t.type === 'revenue') income += t.amount;
            if (t.type === 'expense') expense += t.amount;
        });
        return { monthlyIncome: income, monthlyExpense: expense };
    }, [currentMonthTransactions]);

    const chartData = useMemo(() => {
        const expensesByCategory = currentMonthTransactions
            .filter(t => t.type === 'expense' && t.category_id)
            .reduce((acc, t) => {
                const category = categoryMap[t.category_id!];
                const catName = category ? category.name : 'Outros';
                acc[catName] = (acc[catName] || 0) + t.amount;
                return acc;
            }, {} as Record<string, number>);

        return Object.entries(expensesByCategory)
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);
    }, [currentMonthTransactions, categoryMap]);

    const { projectedBalance, pendingIncome, pendingExpense } = useMemo(() => {
        const todayStr = todayLocalISO();
        const transactionsUpToCurrentMonth = (transactions || []).filter(t => {
            if (!t || !t.date) return false;
            const d = parseDateLocal(t.date);
            return !isNaN(d.getTime()) && d <= currentMonthEnd;
        });

        let pIncome = 0;
        let pExpense = 0;

        transactionsUpToCurrentMonth.forEach(t => {
            if (t.type === 'revenue' && (t.is_paid !== true || t.date > todayStr)) {
                pIncome += t.amount;
            } else if (t.type === 'expense' && (t.is_paid !== true || t.date > todayStr) && t.payment_method !== 'cartao_credito') {
                pExpense += t.amount;
            }
        });

        return { 
            pendingIncome: pIncome, 
            pendingExpense: pExpense, 
            projectedBalance: totalBalance + pIncome - pExpense 
        };
    }, [transactions, currentMonthEnd, totalBalance]);

    // Ritmo de gastos: quanto ainda deve sair até o fim do mês se o padrão diário continuar.
    // Considera só gastos variáveis que saem do saldo (sem fixos, parcelados e cartão de crédito).
    const spendingPace = useMemo(() => {
        const now = new Date();
        if (now.getMonth() !== selectedMonth || now.getFullYear() !== selectedYear) return null;
        const day = now.getDate();
        const remainingDays = currentMonthEnd.getDate() - day;
        const today = todayLocalISO();
        const variableSpent = currentMonthTransactions
            .filter(t => t.type === 'expense' && !t.is_fixed && (t.installments || 1) <= 1 && t.payment_method !== 'cartao_credito' && t.date <= today)
            .reduce((sum, t) => sum + t.amount, 0);
        if (day < 3 || variableSpent <= 0 || remainingDays <= 0) return null;
        const perDay = variableSpent / day;
        const extra = perDay * remainingDays;
        return { perDay, extra, remainingDays, finalBalance: projectedBalance - extra };
    }, [selectedMonth, selectedYear, currentMonthEnd, currentMonthTransactions, projectedBalance]);

    const COLORS = ['#7c6cff', '#22c55e', '#f59e0b', '#fb7185', '#06b6d4', '#a78bfa', '#f97316', '#14b8a6'];

    const [activeIndex, setActiveIndex] = useState(-1);

    const getGreeting = () => {
        const hour = new Date().getHours();
        if (hour >= 5 && hour < 12) return { text: "Bom dia", icon: <Sunrise size={20} className="text-amber-500" /> };
        if (hour >= 12 && hour < 18) return { text: "Boa tarde", icon: <Sun size={20} className="text-orange-500" /> };
        return { text: "Boa noite", icon: <Moon size={20} className="text-indigo-400" /> };
    };

    const greeting = getGreeting();
    
    // Pegar apenas o primeiro nome para o comprimento
    const firstName = useMemo(() => {
        const fullName = user?.user_metadata?.full_name || 'Usuário';
        return fullName.split(' ')[0];
    }, [user]);

    const onPieEnter = (_: any, index: number) => {
        setActiveIndex(index);
    };

    // Faturas de cartão ainda abertas no mês escolhido
    const openCardBills = useMemo(() => currentMonthTransactions
        .filter(t => t.type === 'expense' && t.payment_method === 'cartao_credito' && t.is_paid !== true)
        .reduce((sum, t) => sum + t.amount, 0), [currentMonthTransactions]);

    const monthBalance = monthlyIncome - monthlyExpense;
    const savingsRate = monthlyIncome > 0 ? Math.round((monthBalance / monthlyIncome) * 100) : null;

    // Avisos do banco (celular ou e-mail) esperando conferência
    const [pendingCount, setPendingCount] = useState(0);
    useEffect(() => {
        supabase.from('pending_imports').select('id', { count: 'exact', head: true }).eq('status', 'pending')
            .then(({ count }) => setPendingCount(count || 0));
    }, [transactions]);

    const monthLabel = setYear(setMonth(new Date(), selectedMonth), selectedYear).toLocaleDateString('pt-BR', { month: 'long' });


    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center p-12 h-screen">
                <div className="w-16 h-16 relative">
                    <div className="absolute inset-0 rounded-xl border-4 border-[var(--bg-secondary)] border-t-[var(--color-conta)] animate-spin"></div>
                </div>
                <p className="mt-6 text-[var(--text-secondary)] font-bold tracking-widest uppercase text-xs">Carregando...</p>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-6 pb-12">
            {/* Cabeçalho */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rise-in">
                <div>
                    <p className="text-[var(--text-secondary)] text-sm font-semibold flex items-center gap-2">
                        {greeting.icon} {greeting.text}, {firstName}
                    </p>
                    <h1 className="text-3xl md:text-4xl font-black text-[var(--text-primary)] tracking-tight mt-1">Seu dinheiro em {monthLabel}</h1>
                </div>
                <div className="card-soft py-1 px-1 self-start md:self-auto">
                    <PeriodFilter />
                </div>
            </div>

            {pendingCount > 0 && (
                <Link to="/importar" className="card-soft p-4 flex items-center gap-3 hover:bg-[var(--accent-soft)] transition-colors rise-in">
                    <div className="icon-chip bg-[var(--accent-soft)] text-[var(--accent)]"><Smartphone size={20} /></div>
                    <div className="flex-1">
                        <p className="font-black text-[var(--text-primary)]">{pendingCount} {pendingCount === 1 ? 'gasto novo chegou' : 'gastos novos chegaram'} pelos avisos do banco</p>
                        <p className="text-xs text-[var(--text-secondary)]">Toque para conferir a categoria e lançar.</p>
                    </div>
                    <ChevronRight size={18} className="text-[var(--text-secondary)]" />
                </Link>
            )}

            {/* Números principais */}
            <div className="hero-card p-6 md:p-8 rise-in">
                <div className="relative z-10 flex flex-col gap-6">
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <p className="text-white/70 text-xs font-bold uppercase tracking-[0.18em] flex items-center gap-2"><Wallet size={14} /> Saldo nas contas</p>
                            <p className="text-4xl md:text-5xl font-black tracking-tight mt-2 tabular">{formatCurrency(totalBalance)}</p>
                        </div>
                        <div className="hero-pill px-4 py-3 text-right">
                            <p className="text-white/70 text-[10px] font-bold uppercase tracking-widest">Fim do mês</p>
                            <p className={`text-lg md:text-xl font-black tabular ${projectedBalance < 0 ? 'text-rose-200' : ''}`}>{formatCurrency(projectedBalance)}</p>
                        </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 md:gap-3">
                        <div className="hero-pill p-3 md:p-4">
                            <p className="text-white/70 text-[10px] md:text-xs font-bold flex items-center gap-1"><ArrowUpRight size={14} /> Entrou</p>
                            <p className="text-base md:text-2xl font-black tabular mt-1">{formatCurrency(monthlyIncome)}</p>
                        </div>
                        <div className="hero-pill p-3 md:p-4">
                            <p className="text-white/70 text-[10px] md:text-xs font-bold flex items-center gap-1"><ArrowDownRight size={14} /> Saiu</p>
                            <p className="text-base md:text-2xl font-black tabular mt-1">{formatCurrency(monthlyExpense)}</p>
                        </div>
                        <div className="hero-pill p-3 md:p-4">
                            <p className="text-white/70 text-[10px] md:text-xs font-bold flex items-center gap-1"><PiggyBank size={14} /> Sobrou</p>
                            <p className={`text-base md:text-2xl font-black tabular mt-1 ${monthBalance < 0 ? 'text-rose-200' : ''}`}>{formatCurrency(monthBalance)}</p>
                        </div>
                    </div>

                    {savingsRate !== null && (
                        <div>
                            <div className="flex justify-between text-[11px] font-bold text-white/75 mb-1.5">
                                <span>{savingsRate >= 0 ? `Você guardou ${savingsRate}% do que entrou` : `Saiu ${Math.abs(savingsRate)}% a mais do que entrou`}</span>
                                <span>{Math.min(100, Math.round((monthlyExpense / Math.max(monthlyIncome, 1)) * 100))}% gasto</span>
                            </div>
                            <div className="h-2 rounded-full bg-white/15 overflow-hidden">
                                <div className="h-full rounded-full bg-white/90 transition-all duration-1000" style={{ width: `${Math.min(100, (monthlyExpense / Math.max(monthlyIncome, 1)) * 100)}%` }} />
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Previsão e compromissos */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 rise-in-2">
                <div className="card-soft p-4 md:p-5">
                    <div className="icon-chip bg-[var(--color-receita-light)] text-[var(--color-receita)] mb-3"><TrendingUp size={18} /></div>
                    <p className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">A receber</p>
                    <p className="text-xl md:text-2xl font-black text-[var(--color-receita)] tabular mt-0.5">+{formatCurrency(pendingIncome)}</p>
                </div>
                <div className="card-soft p-4 md:p-5">
                    <div className="icon-chip bg-[var(--color-despesa-light)] text-[var(--color-despesa)] mb-3"><TrendingDown size={18} /></div>
                    <p className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">A pagar</p>
                    <p className="text-xl md:text-2xl font-black text-[var(--color-despesa)] tabular mt-0.5">-{formatCurrency(pendingExpense)}</p>
                </div>
                <Link to="/cartoes" className="card-soft p-4 md:p-5 transition-colors">
                    <div className="icon-chip bg-[var(--accent-soft)] text-[var(--accent)] mb-3"><CreditCard size={18} /></div>
                    <p className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">Cartões no mês</p>
                    <p className="text-xl md:text-2xl font-black text-[var(--text-primary)] tabular mt-0.5">{formatCurrency(openCardBills)}</p>
                </Link>
                <div className="card-soft p-4 md:p-5">
                    <div className="icon-chip bg-[var(--color-meta-light)] text-[var(--color-meta)] mb-3"><Gauge size={18} /></div>
                    <p className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">No ritmo atual</p>
                    <p className={`text-xl md:text-2xl font-black tabular mt-0.5 ${(spendingPace ? spendingPace.finalBalance : projectedBalance) < 0 ? 'text-[var(--color-despesa)]' : 'text-[var(--text-primary)]'}`}>
                        {formatCurrency(spendingPace ? spendingPace.finalBalance : projectedBalance)}
                    </p>
                    {spendingPace && <p className="text-[11px] text-[var(--text-secondary)] mt-1">{formatCurrency(spendingPace.perDay)}/dia no dia a dia</p>}
                </div>
            </div>

            <MaintenanceAlerts />

            <BudgetCard />

            {/* Gráfico e últimos lançamentos */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 rise-in-3">
                <div className="xl:col-span-2 card-soft p-6 md:p-8">
                    <h3 className="font-black text-[var(--text-primary)] text-base mb-6 flex items-center gap-2">
                        <PieChartIcon size={18} className="text-[var(--accent)]"/> Para onde foi o dinheiro
                    </h3>

                    {chartData.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                            <div className="h-[260px] w-full relative">
                                <ResponsiveContainer width="100%" height="100%">
                                    <RechartsPieChart>
                                        <Pie
                                            data={chartData}
                                            cx="50%"
                                            cy="50%"
                                            innerRadius="62%"
                                            outerRadius="92%"
                                            paddingAngle={3}
                                            dataKey="value"
                                            stroke="none"
                                            cornerRadius={6}
                                            onMouseEnter={onPieEnter}
                                            onClick={onPieEnter}
                                            animationDuration={900}
                                        >
                                            {chartData.map((_entry, index) => (
                                                <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                            ))}
                                        </Pie>
                                    </RechartsPieChart>
                                </ResponsiveContainer>
                                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-10">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-[var(--text-secondary)] truncate w-full">
                                        {activeIndex !== -1 && chartData[activeIndex] ? chartData[activeIndex].name : 'Total'}
                                    </p>
                                    <p className="text-xl font-black text-[var(--text-primary)] tabular truncate w-full">
                                        {formatCurrency(activeIndex !== -1 && chartData[activeIndex] ? chartData[activeIndex].value : monthlyExpense)}
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-col gap-2.5">
                                {chartData.slice(0, 7).map((c, i) => {
                                    const pct = monthlyExpense > 0 ? (c.value / monthlyExpense) * 100 : 0;
                                    return (
                                        <button type="button" key={c.name} onClick={() => setActiveIndex(i)} className="text-left">
                                            <div className="flex items-center justify-between text-sm mb-1">
                                                <span className="flex items-center gap-2 font-bold text-[var(--text-primary)] truncate">
                                                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: COLORS[i % COLORS.length] }} />
                                                    {c.name}
                                                </span>
                                                <span className="font-black text-[var(--text-primary)] tabular">{formatCurrency(c.value)}</span>
                                            </div>
                                            <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                                                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: COLORS[i % COLORS.length] }} />
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <div className="h-[220px] flex flex-col items-center justify-center text-[var(--text-secondary)] rounded-2xl bg-[var(--bg-secondary)]">
                            <PieChartIcon size={36} className="opacity-20 mb-3"/>
                            <p className="font-bold">Nenhum gasto neste mês ainda</p>
                        </div>
                    )}
                </div>

                <div className="xl:col-span-1 card-soft p-6 flex flex-col">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-black text-[var(--text-primary)] text-base flex items-center gap-2">
                            <Clock size={16} className="text-[var(--accent)]"/> Últimos lançamentos
                        </h3>
                        <Link to="/extrato" className="text-xs font-bold text-[var(--accent)] hover:opacity-70">Ver tudo</Link>
                    </div>
                    <div className="flex flex-col divide-y divide-[var(--border-color)]">
                        {transactions.slice(0, 7).map((t) => {
                            const isRevenue = t.type === 'revenue';
                            const category = categoryMap[t.category_id!];
                            return (
                                <div key={t.id} className="flex items-center justify-between py-3 gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className={`icon-chip !w-9 !h-9 ${isRevenue ? 'bg-[var(--color-receita-light)] text-[var(--color-receita)]' : 'bg-[var(--color-despesa-light)] text-[var(--color-despesa)]'}`}>
                                            {isRevenue ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="font-bold text-sm text-[var(--text-primary)] truncate">{t.description}</p>
                                            <p className="text-[11px] text-[var(--text-secondary)] font-medium">{category?.name || 'Geral'} · {t.date.split('-').reverse().slice(0, 2).join('/')}</p>
                                        </div>
                                    </div>
                                    <p className={`font-black text-sm tabular whitespace-nowrap ${isRevenue ? 'text-[var(--color-receita)]' : 'text-[var(--text-primary)]'}`}>
                                        {isRevenue ? '+' : '-'}{formatCurrency(t.amount)}
                                    </p>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Progresso (gamificação) */}
            <div className="card-soft p-5 flex flex-col md:flex-row md:items-center gap-4">
                <div className="flex items-center gap-4 flex-1">
                    <div className="icon-chip !w-12 !h-12 bg-[var(--color-xp-light)] text-[var(--color-xp)]"><Zap size={24} /></div>
                    <div>
                        <p className="font-black text-[var(--text-primary)]">Nível {level} <span className="text-[var(--text-secondary)] text-sm font-bold ml-1">{rankName}</span></p>
                        <p className="text-xs text-[var(--text-secondary)]">{currentXP} de {xpForNextLevel} XP para o próximo nível</p>
                    </div>
                </div>
                <div className="w-full md:max-w-sm h-2 bg-[var(--bg-secondary)] rounded-full overflow-hidden">
                    <div className="h-full bg-[var(--color-xp)] rounded-full transition-all duration-1000" style={{ width: `${progressPercentage}%` }}></div>
                </div>
            </div>
        </div>
    );
}
