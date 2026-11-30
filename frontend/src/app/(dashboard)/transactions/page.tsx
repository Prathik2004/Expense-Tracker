"use client";

import { Fragment, useState, useEffect, useMemo } from "react";
import api from "@/lib/api";
import dynamic from 'next/dynamic';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { format, isToday, isYesterday } from "date-fns";
import {
    Plus,
    Search,
    Filter,
    Download,
    FileText,
    X,
    Loader2,
    Edit2,
    Trash2,
    Copy
} from "lucide-react";
import { TransactionRow } from "@/components/transactions/TransactionRow";
import { hapticWarning } from "@/lib/haptic";
import { toast } from "sonner";
import { useNotificationStore } from "@/store/notification.store";
import { useTransactions } from "@/hooks/useTransactions";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const AddTransactionModal = dynamic(() => import("@/components/transactions/AddTransactionModal").then(mod => mod.AddTransactionModal), { ssr: false });

interface ActivityTransaction {
    _id: string;
    date: string;
    type: "income" | "expense" | "investment";
    amount: number;
    category: string;
    description?: string;
    createdAt?: string;
    updatedAt?: string;
}

const EMPTY_TRANSACTIONS: ActivityTransaction[] = [];

export default function TransactionsPage() {
    const queryClient = useQueryClient();
    const notifications = useNotificationStore();

    // Filters
    const [type, setType] = useState<string>("all");
    const [search, setSearch] = useState("");
    const [startDate, setStartDate] = useState("");
    const [endDate, setEndDate] = useState("");
    const [minAmount, setMinAmount] = useState("");
    const [maxAmount, setMaxAmount] = useState("");
    const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
    const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
    const [isExportOpen, setIsExportOpen] = useState(false);

    const [limit, setLimit] = useState(7);

    // UI State
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingTransaction, setEditingTransaction] = useState<ActivityTransaction | Omit<ActivityTransaction, "_id" | "createdAt" | "updatedAt"> | null>(null);
    const [expandedTransactionId, setExpandedTransactionId] = useState<string | null>(null);

    const filters = {
        type,
        search,
        startDate,
        endDate,
        minAmount,
        maxAmount,
        category: selectedCategories.join(','),
        page: 1,
        limit,
    };

    const {
        data,
        isLoading,
        isFetching
    } = useTransactions(filters);

    const transactions: ActivityTransaction[] = data?.data ?? EMPTY_TRANSACTIONS;
    const total = data?.totalItems || 0;
    const loadedCount = transactions.length;
    const { data: monthlySummary, isError: isSummaryError } = useQuery({
        queryKey: ["transactions", "summary"],
        queryFn: async () => {
            const response = await api.get("/transactions/summary");
            return response.data as { income: number; expense: number; investment: number; balance: number };
        },
    });

    useEffect(() => {
        const handleSync = () => {
            void queryClient.invalidateQueries({ queryKey: ['transactions'] });
        };

        window.addEventListener('sync_transactions', handleSync);
        return () => {
            window.removeEventListener('sync_transactions', handleSync);
        };
    }, [queryClient]);

    const resetPagination = () => {
        setLimit(7);
    };

    const groupedTransactions = useMemo(() => {
        const groups = new Map<string, { date: Date; transactions: ActivityTransaction[]; net: number }>();
        transactions.forEach((tx) => {
            const date = new Date(tx.date);
            const key = format(date, "yyyy-MM-dd");
            const group = groups.get(key) || { date, transactions: [], net: 0 };
            group.transactions.push(tx);
            group.net += tx.type === "income" ? tx.amount : -tx.amount;
            groups.set(key, group);
        });
        return Array.from(groups.entries());
    }, [transactions]);

    const getDayLabel = (date: Date) => {
        if (isToday(date)) return "Today";
        if (isYesterday(date)) return "Yesterday";
        return format(date, "d MMM yyyy");
    };

    const formatMoney = (amount: number) => amount.toLocaleString("en-IN", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });

    const handleDelete = async (id: string) => {
        hapticWarning();
        toast.warning("Confirm Deletion", {
            description: "Are you sure you want to delete this transaction? This action cannot be undone.",
            action: {
                label: "Delete",
                onClick: async () => {
                    try {
                        await api.delete(`/transactions/${id}`);
                        toast.success("Transaction deleted successfully");
                        void queryClient.invalidateQueries({ queryKey: ['transactions'] });
                    } catch (err) {
                        console.error("Failed to delete transaction", err);
                        toast.error("Failed to delete transaction. Please try again.");
                    }
                },
            },
            cancel: {
                label: "Cancel",
                onClick: () => { },
            },
            duration: 10000,
        });
    };

    const handleEdit = (tx: ActivityTransaction) => {
        setEditingTransaction(tx);
        setIsModalOpen(true);
    };

    const handleCopy = (tx: ActivityTransaction) => {
        setEditingTransaction({
            type: tx.type,
            amount: tx.amount,
            category: tx.category,
            description: tx.description,
            date: tx.date,
        });
        setIsModalOpen(true);
        toast.info("Transaction details copied", {
            description: "Review and save to duplicate."
        });
    };

    const getQueryParams = () => {
        let query = `?type=${type}`;
        if (startDate) query += `&startDate=${startDate}`;
        if (endDate) query += `&endDate=${endDate}`;
        if (minAmount) query += `&minAmount=${minAmount}`;
        if (maxAmount) query += `&maxAmount=${maxAmount}`;
        if (selectedCategories.length > 0) query += `&category=${selectedCategories.join(',')}`;
        if (search) query += `&search=${search}`;
        return query;
    };

    const handleExportCSV = async () => {
        notifications.show({ type: 'loading', message: 'Preparing CSV...', progress: 30 });
        try {
            const query = getQueryParams();
            const res = await api.get(`/transactions/export/csv${query}`, {
                responseType: 'blob',
                onDownloadProgress: (progressEvent) => {
                    const percentCompleted = Math.round((progressEvent.loaded * 100) / (progressEvent.total || 1000000));
                    notifications.update({ progress: percentCompleted });
                }
            });
            notifications.update({ type: 'success', message: 'CSV Exported!', progress: 100 });

            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', 'transactions.csv');
            document.body.appendChild(link);
            link.click();
            link.remove();

            setTimeout(() => notifications.hide(), 3000);
        } catch (err) {
            console.error("Failed to export contents", err);
            notifications.show({ type: 'error', message: 'CSV Export Failed' });
        }
    };

    const handleExportPDF = async () => {
        notifications.show({ type: 'loading', message: 'Generating PDF Report...', progress: 20 });
        try {
            const query = getQueryParams();
            const res = await api.get(`/transactions/export/pdf${query}`, {
                responseType: 'blob',
                onDownloadProgress: (progressEvent) => {
                    const percentCompleted = Math.round((progressEvent.loaded * 100) / (progressEvent.total || 3000000));
                    notifications.update({ progress: percentCompleted });
                }
            });
            notifications.update({ type: 'success', message: 'Report Ready!', progress: 100 });

            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', 'financial_report.pdf');
            document.body.appendChild(link);
            link.click();
            link.remove();

            setTimeout(() => notifications.hide(), 3000);
        } catch (err) {
            console.error("Failed to export PDF", err);
            notifications.show({ type: 'error', message: 'PDF Export Failed' });
        }
    };

    const CATEGORIES_LIST = [
        "Food", "Transport", "Housing", "Utilities", "Entertainment", "Healthcare", "Shopping",
        "Salary", "Freelance", "Gift", "Refund",
        "Indian Stocks", "US Stocks", "Mutual Funds", "Gold", "Silver", "Bonds", "Crypto", "Other"
    ].sort();


    return (
        <div className="mx-auto w-full max-w-5xl space-y-4 pb-24 md:pb-8">
            <div className="flex items-center justify-between gap-3">
                <h1 className="text-[28px] font-bold leading-tight tracking-tight">Activity</h1>
                <div className="flex shrink-0 items-center gap-2">
                    <div className="relative">
                        <Button
                            type="button"
                            variant="outline"
                            aria-label="Export"
                            aria-expanded={isExportOpen}
                            onClick={() => setIsExportOpen((open) => !open)}
                            className="h-11 w-11 rounded-[14px] p-0"
                        >
                            <Download className="h-[18px] w-[18px]" />
                        </Button>
                        {isExportOpen && (
                            <div className="absolute right-0 top-12 z-30 w-44 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
                                <button
                                    type="button"
                                    onClick={() => { setIsExportOpen(false); void handleExportCSV(); }}
                                    className="flex h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                >
                                    <Download className="h-4 w-4" />
                                    Export CSV
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { setIsExportOpen(false); void handleExportPDF(); }}
                                    className="flex h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                >
                                    <FileText className="h-4 w-4" />
                                    PDF report
                                </button>
                            </div>
                        )}
                    </div>
                    <Button
                        type="button"
                        onClick={() => { setEditingTransaction(null); setIsModalOpen(true); }}
                        className="h-11 rounded-xl px-4 text-sm"
                    >
                        <Plus className="mr-1 h-4 w-4" />
                        Add
                    </Button>
                </div>
            </div>

            <section className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
                <p className="text-[13px] text-zinc-500 dark:text-zinc-400">{format(new Date(), "MMMM yyyy")} · net</p>
                <p className={`mt-1 text-[34px] font-bold leading-tight tracking-tight ${monthlySummary?.balance !== undefined && monthlySummary.balance < 0 ? "text-rose-500" : ""}`}>
                    {monthlySummary?.balance !== undefined && monthlySummary.balance < 0 ? "−" : "+"}₹{formatMoney(Math.abs(monthlySummary?.balance || 0))}
                </p>
                {isSummaryError && <p role="alert" className="mt-1 text-xs text-rose-500">Monthly summary could not be loaded.</p>}
                <div className="mt-4 grid grid-cols-3">
                    <div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Income</p>
                        <p className="mt-1 text-sm font-semibold text-emerald-500">₹{formatMoney(monthlySummary?.income || 0)}</p>
                    </div>
                    <div className="border-l border-zinc-200 pl-3 sm:pl-4 dark:border-zinc-800">
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Expense</p>
                        <p className="mt-1 text-sm font-semibold text-rose-500">₹{formatMoney(monthlySummary?.expense || 0)}</p>
                    </div>
                    <div className="border-l border-zinc-200 pl-3 sm:pl-4 dark:border-zinc-800">
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Invested</p>
                        <p className="mt-1 text-sm font-semibold text-violet-500">₹{formatMoney(monthlySummary?.investment || 0)}</p>
                    </div>
                </div>
            </section>

            <section className="space-y-3">
            <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-zinc-400" />
                    <Input
                        aria-label="Search transactions"
                        placeholder="Search transactions"
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); resetPagination(); }}
                        className="h-12 rounded-[14px] pl-11"
                    />
                </div>
                <Button
                    type="button"
                    variant={isAdvancedOpen ? "secondary" : "outline"}
                    aria-label="Filters"
                    aria-expanded={isAdvancedOpen}
                    onClick={() => setIsAdvancedOpen((open) => !open)}
                    className="h-12 w-12 shrink-0 rounded-[14px] p-0"
                >
                    <Filter className="h-4 w-4" />
                </Button>
            </div>

                {isAdvancedOpen && (
                    <div className="grid grid-cols-1 gap-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm animate-in fade-in slide-in-from-top-2 duration-200 sm:grid-cols-2 lg:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-900/70">
                        <div className="space-y-2">
                            <label className="text-[11px] font-medium uppercase text-zinc-400">Date Range</label>
                            <div className="flex gap-2">
                                <Input
                                    type="date"
                                    value={startDate}
                                    onChange={(e) => { setStartDate(e.target.value); resetPagination(); }}
                                    className="h-9 text-xs"
                                />
                                <Input
                                    type="date"
                                    value={endDate}
                                    onChange={(e) => { setEndDate(e.target.value); resetPagination(); }}
                                    className="h-9 text-xs"
                                />
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[11px] font-medium uppercase text-zinc-400">Amount Range (₹)</label>
                            <div className="flex gap-2">
                                <Input
                                    type="number"
                                    placeholder="Min"
                                    value={minAmount}
                                    onChange={(e) => { setMinAmount(e.target.value); resetPagination(); }}
                                    className="h-9 text-xs"
                                />
                                <Input
                                    type="number"
                                    placeholder="Max"
                                    value={maxAmount}
                                    onChange={(e) => { setMaxAmount(e.target.value); resetPagination(); }}
                                    className="h-9 text-xs"
                                />
                            </div>
                        </div>
                        <div className="space-y-2 lg:col-span-2">
                            <label className="text-[11px] font-medium uppercase text-zinc-400">Categories</label>
                            <div className="flex flex-wrap gap-1.5 max-h-[100px] overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-zinc-200 dark:scrollbar-thumb-zinc-800">
                                {CATEGORIES_LIST.map(cat => (
                                    <Badge
                                        key={cat}
                                        variant={selectedCategories.includes(cat) ? "default" : "outline"}
                                        className={`cursor-pointer h-6 text-[10px] px-2 ${selectedCategories.includes(cat) ? 'bg-primary' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}
                                        onClick={() => {
                                            if (selectedCategories.includes(cat)) {
                                                setSelectedCategories(selectedCategories.filter(c => c !== cat));
                                            } else {
                                                setSelectedCategories([...selectedCategories, cat]);
                                            }
                                            resetPagination();
                                        }}
                                    >
                                        {cat}
                                    </Badge>
                                ))}
                            </div>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2 pt-2">
                            <Button
                                variant="ghost"
                                size="sm"
                                className="text-xs h-8"
                                onClick={() => {
                                    setStartDate("");
                                    setEndDate("");
                                    setMinAmount("");
                                    setMaxAmount("");
                                    setSelectedCategories([]);
                                    setSearch("");
                                    setType("all");
                                    resetPagination();
                                }}
                            >
                                <X className="w-3 h-3 mr-1" />
                                Clear All
                            </Button>
                        </div>
                    </div>
                )}
            </section>

            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                {([
                    ["all", "All"],
                    ["expense", "Expense"],
                    ["income", "Income"],
                    ["investment", "Invest"],
                ] as [string, string][]).map(([value, label]) => (
                    <button
                        key={value}
                        type="button"
                        onClick={() => { setType(value); resetPagination(); }}
                        className={`h-9 shrink-0 rounded-full px-4 text-sm font-medium transition ${
                            type === value
                                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                        }`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            <div className="relative">
                {isFetching && (
                    <div className="absolute inset-x-0 top-0 h-1 bg-primary/20 animate-pulse transition-opacity duration-300 z-10">
                        <div className="h-full bg-primary animate-[shimmer_2s_infinite]" style={{ width: '40%' }} />
                    </div>
                )}
                <div className="space-y-3 md:hidden">
                    {isLoading ? (
                        <div className="flex h-40 items-center justify-center">
                            <Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" />
                        </div>
                    ) : transactions.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center text-sm text-zinc-500 dark:border-zinc-700">
                            No transactions found.
                        </div>
                    ) : (
                        groupedTransactions.map(([dayKey, group]) => (
                            <section key={dayKey}>
                                <div className="flex items-center justify-between px-1 pb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                                    <span>{getDayLabel(group.date)}</span>
                                    <span className={group.net >= 0 ? "text-emerald-500" : "text-zinc-600 dark:text-zinc-300"}>
                                        {group.net < 0 ? "−" : "+"}₹{formatMoney(Math.abs(group.net))}
                                    </span>
                                </div>
                                <div className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
                                    {group.transactions.map((tx) => (
                                        <TransactionRow
                                            key={tx._id}
                                            transaction={tx}
                                            onEdit={handleEdit}
                                            onDelete={handleDelete}
                                            onCopy={handleCopy}
                                        />
                                    ))}
                                </div>
                            </section>
                        ))
                    )}
                </div>

                <div className="hidden overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm md:block dark:border-zinc-800 dark:bg-zinc-900/70">
                    <Table className="min-w-[842px] table-fixed">
                        <TableHeader>
                            <TableRow className="bg-zinc-50/50 dark:bg-zinc-900/50 hover:bg-zinc-50/50 dark:hover:bg-zinc-900/50">
                                <TableHead className="w-[112px]">Date</TableHead>
                                <TableHead className="w-[300px]">Description</TableHead>
                                <TableHead className="w-[150px]">Category</TableHead>
                                <TableHead className="w-[130px]">Type</TableHead>
                                <TableHead className="w-[150px] text-right">Amount</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {isLoading ? (
                                <TableRow>
                                    <TableCell colSpan={5} className="h-24 text-center">
                                        <Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" />
                                    </TableCell>
                                </TableRow>
                            ) : transactions.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={5} className="h-24 text-center text-zinc-500">
                                        No transactions found.
                                    </TableCell>
                                </TableRow>
                            ) : (
                                transactions.map((tx) => {
                                    const isExpanded = expandedTransactionId === tx._id;
                                    return (
                                        <Fragment key={tx._id}>
                                            <TableRow
                                                aria-expanded={isExpanded}
                                                tabIndex={0}
                                                onClick={() => setExpandedTransactionId(isExpanded ? null : tx._id)}
                                                onKeyDown={(event) => {
                                                    if (event.key === "Enter" || event.key === " ") {
                                                        event.preventDefault();
                                                        setExpandedTransactionId(isExpanded ? null : tx._id);
                                                    }
                                                }}
                                                className="cursor-pointer hover:bg-zinc-50/70 dark:hover:bg-zinc-800/50"
                                            >
                                                <TableCell className="w-[112px] whitespace-nowrap font-medium text-xs">
                                                    {format(new Date(tx.date), 'MMM dd, yyyy')}
                                                </TableCell>
                                                <TableCell className="w-[300px] max-w-[300px] truncate" title={tx.description || ""}>
                                                    {tx.description || '-'}
                                                </TableCell>
                                                <TableCell className="w-[150px]">
                                                    <Badge variant="outline" className="max-w-full truncate font-normal text-[11px]">
                                                        {tx.category}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="w-[130px]">
                                                    <Badge
                                                        variant="secondary"
                                                        className={`text-[11px] ${tx.type === 'income' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' :
                                                            tx.type === 'expense' ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400' :
                                                                'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                                                            }`}
                                                    >
                                                        {tx.type.charAt(0).toUpperCase() + tx.type.slice(1)}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className={`w-[150px] whitespace-nowrap text-right font-semibold ${tx.type === 'income' ? 'text-emerald-600 dark:text-emerald-500' : tx.type === 'expense' ? 'text-zinc-900 dark:text-zinc-100' : 'text-purple-600 dark:text-purple-500'}`}>
                                                    {tx.type === 'expense' ? '−' : '+'}₹{tx.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </TableCell>
                                            </TableRow>
                                            {isExpanded && (
                                                <TableRow className="bg-zinc-50/70 hover:bg-zinc-50/70 dark:bg-zinc-800/40 dark:hover:bg-zinc-800/40">
                                                    <TableCell colSpan={5} className="py-2">
                                                        <div className="flex items-center gap-2">
                                                            <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => handleEdit(tx)}>
                                                                <Edit2 className="h-3.5 w-3.5" />
                                                                Edit
                                                            </Button>
                                                            <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => handleCopy(tx)}>
                                                                <Copy className="h-3.5 w-3.5" />
                                                                Copy
                                                            </Button>
                                                            <Button size="sm" variant="outline" className="h-8 gap-1.5 border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40" onClick={() => handleDelete(tx._id)}>
                                                                <Trash2 className="h-3.5 w-3.5" />
                                                                Delete
                                                            </Button>
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            )}
                                        </Fragment>
                                    );
                                })
                            )}
                        </TableBody>
                    </Table>
                </div>
            </div>

            {total > 0 && (
                <p className="pt-1 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    Showing {loadedCount} of {total}
                </p>
            )}
            {loadedCount < total && (
                <button
                    type="button"
                    disabled={isFetching}
                    onClick={() => setLimit((currentLimit) => currentLimit + 7)}
                    className="h-11 w-full rounded-xl bg-zinc-100 text-sm font-semibold text-zinc-800 transition-colors hover:bg-zinc-200 disabled:opacity-60 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                    {isFetching ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Show more"}
                </button>
            )}

            <AddTransactionModal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                onSuccess={() => {
                    void queryClient.invalidateQueries({ queryKey: ['transactions'] });
                }}
                transaction={editingTransaction}
            />
        </div>
    );
}
