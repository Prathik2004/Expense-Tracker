"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import dynamic from 'next/dynamic';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useNotificationStore } from "@/store/notification.store";

import { KPICards } from "@/components/dashboard/KPICards";
import { RecentTransactions } from "@/components/dashboard/RecentTransactions";
import { MagicInput } from "@/components/dashboard/MagicInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
    CategoryChartSkeleton,
    RecentTransactionsSkeleton,
    KPICardsSkeleton
} from "@/components/dashboard/DashboardSkeletons";

const CategoryExpenseChart = dynamic(() => import("@/components/dashboard/CategoryExpenseChart").then(mod => mod.CategoryExpenseChart), {
    ssr: false,
    loading: () => <CategoryChartSkeleton />
});
const QuickAddFAB = dynamic(() => import("@/components/transactions/QuickAddFAB").then(mod => mod.QuickAddFAB), { ssr: false });
const AddTransactionModal = dynamic(() => import("@/components/transactions/AddTransactionModal").then(mod => mod.AddTransactionModal), { ssr: false });

const CATEGORIES_LIST = [
    "Food", "Transport", "Housing", "Utilities", "Entertainment", "Healthcare", "Shopping",
    "Salary", "Freelance", "Gift", "Refund",
    "Indian Stocks", "US Stocks", "Mutual Funds", "Gold", "Silver", "Bonds", "Crypto", "Other"
];

const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];

interface DashboardSummary {
    income: number;
    expense: number;
    investment: number;
    balance: number;
    portfolioValue: number;
    categoryBreakdown: { _id: string; total: number }[];
    transactions: { _id: string; date: string; description?: string; category: string; type: string; amount: number }[];
}

export default function DashboardPage() {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentMonthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const [monthlySummaries, setMonthlySummaries] = useState<Record<string, DashboardSummary>>({});
    const [selectedMonthKey, setSelectedMonthKey] = useState(currentMonthKey);
    const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);
    const [calendarYear, setCalendarYear] = useState(currentYear);
    const [selectedYear, selectedMonth] = selectedMonthKey.split('-').map(Number);

    const [isLoading, setIsLoading] = useState(true);
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [editingTransaction, setEditingTransaction] = useState<any>(null);
    const [isNonCriticalHydrated, setIsNonCriticalHydrated] = useState(false);
    const notifications = useNotificationStore();

    useEffect(() => {
        // Stagger hydration of non-critical components to free up mobile CPU
        const timer = setTimeout(() => {
            setIsNonCriticalHydrated(true);
        }, 800);
        return () => clearTimeout(timer);
    }, []);

    const fetchData = useCallback(async () => {
        setIsLoading(true);
        try {
            const [selectedYear, selectedMonth] = selectedMonthKey.split('-').map(Number);
            const [annualResponse, selectedResponse] = await Promise.all([
                api.get(`/transactions/annual-summary?year=${currentYear}`),
                selectedYear === currentYear
                    ? Promise.resolve(null)
                    : api.get(`/transactions/summary?month=${selectedMonth}&year=${selectedYear}`)
            ]);

            setMonthlySummaries(previous => {
                const next = { ...previous };
                annualResponse.data.forEach((summary: DashboardSummary, index: number) => {
                    next[`${currentYear}-${String(index + 1).padStart(2, '0')}`] = summary;
                });
                if (selectedResponse) next[selectedMonthKey] = selectedResponse.data;
                return next;
            });
        } catch (err) {
            console.error("Failed to fetch dashboard data", err);
        } finally {
            setIsLoading(false);
        }
    }, [currentYear, selectedMonthKey]);
    const fetchDataRef = useRef(fetchData);

    useEffect(() => {
        fetchDataRef.current = fetchData;
    }, [fetchData]);

    useEffect(() => {
        const [year, month] = selectedMonthKey.split('-').map(Number);
        if (year === currentYear || monthlySummaries[selectedMonthKey]) return;

        let isCurrentRequest = true;
        setIsLoading(true);
        api.get(`/transactions/summary?month=${month}&year=${year}`)
            .then(response => {
                if (isCurrentRequest) {
                    setMonthlySummaries(previous => ({ ...previous, [selectedMonthKey]: response.data }));
                }
            })
            .catch(err => {
                if (isCurrentRequest) console.error("Failed to fetch selected month summary", err);
            })
            .finally(() => {
                if (isCurrentRequest) setIsLoading(false);
            });

        return () => {
            isCurrentRequest = false;
        };
    }, [currentYear, monthlySummaries, selectedMonthKey]);

    const handleEdit = (tx: any) => {
        setEditingTransaction(tx);
        setIsAddOpen(true);
    };

    const handleMagicAdd = (data: any) => {
        setEditingTransaction({
            ...data,
            type: 'expense',
            date: new Date().toISOString()
        });
        setIsAddOpen(true);
    };

    const handleDelete = async (id: string) => {
        if (!confirm("Are you sure you want to delete this transaction?")) return;
        notifications.show({ type: 'loading', message: 'Deleting...' });
        try {
            await api.delete(`/transactions/${id}`);
            notifications.update({ type: 'success', message: 'Deleted!' });
            fetchData();
            setTimeout(() => notifications.hide(), 2000);
        } catch (err) {
            console.error("Failed to delete transaction", err);
            notifications.show({ type: 'error', message: 'Deletion Failed' });
        }
    };

    useEffect(() => {
        fetchDataRef.current();

        const handleSync = () => fetchDataRef.current();
        window.addEventListener('sync_transactions', handleSync);
        return () => window.removeEventListener('sync_transactions', handleSync);
    }, []);

    useEffect(() => {
        if (typeof window !== 'undefined') {
            const urlParams = new URLSearchParams(window.location.search);
            if (urlParams.get('add') === 'true') {
                setEditingTransaction(null);
                setIsAddOpen(true);
                window.history.replaceState({}, '', '/');
            }
        }
    }, []);

    const activeSummary = monthlySummaries[selectedMonthKey] || null;

    if (isLoading && !activeSummary) {
        return (
            <div className="flex h-[50vh] items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
        );
    }

    const openMonthPicker = () => {
        setCalendarYear(selectedYear);
        setIsMonthPickerOpen(true);
    };

    const selectMonth = (month: number) => {
        setSelectedMonthKey(`${calendarYear}-${String(month + 1).padStart(2, '0')}`);
        setIsMonthPickerOpen(false);
    };

    return (
        <div className="space-y-6 pb-24">
            <div>
                <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
                <p className="mt-1 flex flex-wrap items-center gap-x-1 text-zinc-500 dark:text-zinc-400">
                    Your financial summary for
                    <button
                        type="button"
                        onClick={openMonthPicker}
                        aria-label={`Choose dashboard month, currently ${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`}
                        className="inline-flex items-center gap-1 rounded-md px-1 font-semibold text-emerald-600 transition-colors hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-emerald-400"
                    >
                        {MONTH_NAMES[selectedMonth - 1]}
                        <CalendarDays className="h-4 w-4" aria-hidden="true" />
                    </button>.
                </p>
            </div>

            <Dialog open={isMonthPickerOpen} onOpenChange={setIsMonthPickerOpen}>
                <DialogContent className="max-w-[360px] gap-5 rounded-2xl border border-emerald-500/20 bg-background/95 p-5 shadow-2xl shadow-emerald-950/20 backdrop-blur-xl">
                    <DialogHeader className="pr-8">
                        <DialogTitle className="text-lg font-semibold">Choose a month</DialogTitle>
                        <DialogDescription>View your financial summary for another month.</DialogDescription>
                    </DialogHeader>
                    <div className="flex items-center justify-between rounded-xl bg-muted/50 p-1">
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Previous year"
                            onClick={() => setCalendarYear(year => year - 1)}
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <span className="text-sm font-semibold tabular-nums">{calendarYear}</span>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Next year"
                            disabled={calendarYear >= currentYear}
                            onClick={() => setCalendarYear(year => Math.min(currentYear, year + 1))}
                        >
                            <ChevronRight className="h-4 w-4" />
                        </Button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {MONTH_NAMES.map((monthName, month) => {
                            const isFutureMonth = calendarYear === currentYear && month > currentMonth;
                            const isSelected = calendarYear === selectedYear && month + 1 === selectedMonth;
                            return (
                                <button
                                    key={monthName}
                                    type="button"
                                    disabled={isFutureMonth}
                                    onClick={() => selectMonth(month)}
                                    className={`rounded-xl border px-3 py-3 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                        isSelected
                                            ? "border-emerald-600 bg-emerald-600 text-white shadow-md shadow-emerald-600/20"
                                            : "border-border/70 bg-card hover:border-emerald-500/50 hover:bg-emerald-500/10"
                                    } disabled:cursor-not-allowed disabled:opacity-35`}
                                >
                                    {monthName.slice(0, 3)}
                                </button>
                            );
                        })}
                    </div>
                </DialogContent>
            </Dialog>

            <MagicInput onMagicAdd={handleMagicAdd} categories={CATEGORIES_LIST} />

            <KPICards
                balance={activeSummary?.balance || 0}
                income={activeSummary?.income || 0}
                expense={activeSummary?.expense || 0}
                investment={activeSummary?.investment || 0}
                portfolioValue={activeSummary?.portfolioValue || 0}
            />

            {isNonCriticalHydrated ? (
                <div className="grid gap-4 lg:grid-cols-7">
                    <RecentTransactions
                        transactions={(activeSummary?.transactions || []).slice(0, 5)}
                        onEdit={handleEdit}
                        onDelete={handleDelete}
                    />
                    <CategoryExpenseChart data={activeSummary?.categoryBreakdown || []} />
                </div>
            ) : (
                <div className="grid gap-4 lg:grid-cols-7">
                    <RecentTransactionsSkeleton />
                    <CategoryChartSkeleton />
                </div>
            )}

            <QuickAddFAB onClick={() => { setEditingTransaction(null); setIsAddOpen(true); }} />

            <AddTransactionModal
                isOpen={isAddOpen}
                onClose={() => setIsAddOpen(false)}
                onSuccess={fetchData}
                transaction={editingTransaction}
            />
        </div>
    );
}
