"use client";

import { useState, useEffect } from "react";
import axios from "axios";
import api from "@/lib/api";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle
} from "@/components/ui/dialog";
import { Loader2, X } from "lucide-react";
import { evaluateMath } from "@/lib/mathParser";
import { hapticSuccess } from "@/lib/haptic";
import { useNotificationStore } from "@/store/notification.store";
import { sounds } from "@/lib/sounds";


interface TransactionDraft {
    _id?: string;
    type?: "income" | "expense" | "investment";
    amount?: number;
    category?: string;
    description?: string;
    date?: string | Date;
}

interface AddTxProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
    transaction?: TransactionDraft | null;
}

const CATEGORIES: Record<string, string[]> = {
    expense: ["Food", "Transport", "Housing", "Utilities", "Entertainment", "Healthcare", "Shopping", "Other"],
    income: ["Salary", "Freelance", "Gift", "Refund", "Other"],
    investment: ["Indian Stocks", "US Stocks", "Mutual Funds", "Gold", "Silver", "Bonds", "Crypto", "Other"]
};

export function AddTransactionModal({ isOpen, onClose, onSuccess, transaction }: AddTxProps) {
    const isEdit = !!transaction?._id;

    const [type, setType] = useState<"income" | "expense" | "investment">(transaction?.type || "expense");
    const [amount, setAmount] = useState(transaction?.amount?.toString() || "");
    const [category, setCategory] = useState(transaction?.category || "");
    const [description, setDescription] = useState(transaction?.description || "");
    const [date, setDate] = useState(transaction?.date ? new Date(transaction.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    const [isNoteOpen, setIsNoteOpen] = useState(Boolean(transaction?.description));
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState("");
    const notifications = useNotificationStore();

    // Custom category logic
    const [isAddingCategory, setIsAddingCategory] = useState(false);
    const [newCategory, setNewCategory] = useState("");
    const [predictedAmount, setPredictedAmount] = useState<number | null>(null);

    // Sync form state when transaction changes or modal opens
    useEffect(() => {
        if (isOpen) {
            setType(transaction?.type || "expense");
            setAmount(transaction?.amount?.toString() || "");
            setCategory(transaction?.category || "");
            setDescription(transaction?.description || "");
            setDate(transaction?.date ? new Date(transaction.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
            setIsNoteOpen(Boolean(transaction?.description));
            setIsAddingCategory(false);
            setNewCategory("");
            setPredictedAmount(null);
        }
    }, [isOpen, transaction]);

    // Smart Fill Prediction Logic
    useEffect(() => {
        if (isEdit || !description || description.length < 2) {
            setPredictedAmount(null);
            return;
        }

        const timeoutId = setTimeout(async () => {
            try {
                const res = await api.get(`/transactions/predict?q=${description}`);
                const prediction = res.data;

                if (prediction && prediction.description) {
                    // Update type first if available/different, as it affects category list
                    if (prediction.type && prediction.type !== type) {
                        setType(prediction.type);
                    }

                    // If prediction description matches current partially, auto-complete
                    if (prediction.description.toLowerCase().startsWith(description.toLowerCase()) &&
                        prediction.description.toLowerCase() !== description.toLowerCase()) {

                        setDescription(prediction.description);
                        if (prediction.category) {
                            setCategory(prediction.category);
                        }
                        if (prediction.amount) {
                            setPredictedAmount(prediction.amount);
                        }
                    } else if (prediction.description.toLowerCase() === description.toLowerCase()) {
                        // Just update category and amount suggestion if it's already full
                        if (prediction.category) setCategory(prediction.category);
                        if (prediction.amount) setPredictedAmount(prediction.amount);
                    }
                }
            } catch (err) {
                console.error("Prediction failed", err);
            }
        }, 600);

        return () => clearTimeout(timeoutId);
    }, [description, isEdit, type]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const finalCategory = isAddingCategory ? newCategory.trim() : category;

        if (!amount || !finalCategory || !date) {
            setError("Please fill all required fields");
            sounds.playThud();
            return;
        }

        setIsLoading(true);
        setError("");
        notifications.show({ type: 'loading', message: isEdit ? 'Updating...' : 'Saving...' });

        try {
            const evaluatedAmount = evaluateMath(amount) || parseFloat(amount) || 0;
            const data = {
                type,
                amount: evaluatedAmount,
                category: finalCategory,
                description,
                date: new Date(date).toISOString()
            };

            if (transaction?._id) {
                await api.patch(`/transactions/${transaction._id}`, data);
            } else {
                await api.post("/transactions", data);
            }

            hapticSuccess();
            sounds.playPop();
            notifications.update({ type: 'success', message: isEdit ? 'Updated!' : 'Saved!' });
            onSuccess();
            onClose();

            if (!isEdit) {
                // Reset form only if adding new
                setAmount("");
                setCategory("");
                setDescription("");
            }

            setTimeout(() => notifications.hide(), 3000);
        } catch (err) {
            const message = axios.isAxiosError<{ message?: string }>(err)
                ? err.response?.data?.message
                : undefined;
            setError(message || `Failed to ${isEdit ? 'update' : 'add'} transaction`);
            notifications.show({ type: 'error', message: 'Failed to Save' });
            sounds.playThud();
        } finally {
            setIsLoading(false);
        }
    };

    const finalCategory = isAddingCategory ? newCategory.trim() : category;
    const canSubmit = Boolean(amount.trim() && finalCategory && date && !isLoading);
    const activeSegmentColor = type === "expense"
        ? "text-rose-400"
        : type === "income"
            ? "text-emerald-400"
            : "text-violet-400";
    const submitColors = type === "expense"
        ? "bg-rose-700 hover:bg-rose-600 disabled:bg-rose-950/70"
        : type === "income"
            ? "bg-emerald-700 hover:bg-emerald-600 disabled:bg-emerald-950/70"
            : "bg-violet-700 hover:bg-violet-600 disabled:bg-violet-950/70";

    return (
        <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent
                showCloseButton={false}
                className="bottom-0 left-0 top-auto max-h-[92vh] w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-t-3xl border-0 bg-white p-5 pb-7 text-zinc-950 sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-w-[480px] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl dark:bg-[#151517] dark:text-zinc-100"
            >
                <DialogHeader>
                    <div className="mb-1 flex items-center justify-between">
                        <div>
                            <div className="mx-auto mb-5 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700 sm:hidden" />
                            <DialogTitle className="text-lg font-bold">
                                {isEdit ? "Edit transaction" : "New transaction"}
                            </DialogTitle>
                        </div>
                        <button
                            type="button"
                            aria-label="Close"
                            onClick={onClose}
                            className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                            <X className="h-5 w-5" />
                        </button>
                    </div>
                </DialogHeader>

                <form onSubmit={handleSubmit}>
                    {!isEdit && (
                        <div className="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-zinc-100 p-1 dark:bg-[#0f0f11]">
                            {(["expense", "income", "investment"] as const).map((transactionType) => (
                                <button
                                    key={transactionType}
                                    type="button"
                                    aria-pressed={type === transactionType}
                                    onClick={() => {
                                        setType(transactionType);
                                        setCategory("");
                                        setIsAddingCategory(false);
                                        setNewCategory("");
                                    }}
                                    className={`h-10 rounded-xl text-sm font-medium transition ${
                                        type === transactionType
                                            ? `bg-zinc-200 shadow-sm dark:bg-[#29292d] ${activeSegmentColor}`
                                            : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                                    }`}
                                >
                                    {transactionType === "investment" ? "Invest" : transactionType === "income" ? "Income" : "Expense"}
                                </button>
                            ))}
                        </div>
                    )}

                    <div className="my-5 flex flex-col items-center">
                        <label htmlFor="amount" className="text-xs text-zinc-500 dark:text-zinc-400">Amount</label>
                        <div className="mt-1 flex items-center gap-2">
                            <span className="text-[30px] text-zinc-400">₹</span>
                            <input
                                id="amount"
                                type="text"
                                inputMode="decimal"
                                placeholder={predictedAmount ? predictedAmount.toString() : "0"}
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                onBlur={() => {
                                    const result = evaluateMath(amount);
                                    if (result !== null) setAmount(result.toString());
                                }}
                                className="w-36 bg-transparent text-center text-[44px] font-semibold leading-none outline-none placeholder:text-zinc-400 dark:placeholder:text-zinc-600"
                                required
                                autoFocus={isEdit}
                            />
                        </div>
                        <p className="mt-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
                            Tip: you can type sums like 250+120
                        </p>
                        {predictedAmount && !amount && (
                            <span className="mt-1 text-[10px] text-zinc-400">Suggested: ₹{predictedAmount}</span>
                        )}
                        {amount && evaluateMath(amount) !== null && evaluateMath(amount) !== parseFloat(amount) && (
                            <span className="mt-1 text-[10px] font-medium text-blue-500">
                                Result: ₹{evaluateMath(amount)?.toLocaleString("en-IN")}
                            </span>
                        )}
                    </div>

                    <div className="mb-2 flex items-center justify-between">
                        <span className="text-[11px] font-bold tracking-[0.08em] text-zinc-500">CATEGORY</span>
                        {category && <span className="max-w-[55%] truncate text-xs text-zinc-500">{category}</span>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {CATEGORIES[type].map((item) => (
                            <button
                                key={item}
                                type="button"
                                aria-pressed={category === item && !isAddingCategory}
                                disabled={isEdit}
                                onClick={() => {
                                    setCategory(item);
                                    setIsAddingCategory(false);
                                    setNewCategory("");
                                }}
                                className={`h-10 rounded-full border px-3.5 text-[13px] transition disabled:cursor-not-allowed disabled:opacity-70 ${
                                    category === item && !isAddingCategory
                                        ? `border-transparent bg-zinc-200 dark:bg-[#29292d] ${activeSegmentColor}`
                                        : "border-zinc-200 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                }`}
                            >
                                {item}
                            </button>
                        ))}
                        <button
                            type="button"
                            disabled={isEdit}
                            onClick={() => {
                                setIsAddingCategory(true);
                                setCategory("");
                            }}
                            className={`h-10 rounded-full border px-3.5 text-[13px] text-zinc-600 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-70 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800 ${
                                isAddingCategory ? "border-zinc-400 dark:border-zinc-600" : "border-zinc-200"
                            }`}
                        >
                            + New
                        </button>
                    </div>

                    {isAddingCategory && (
                        <input
                            id="new-category"
                            value={newCategory}
                            onChange={(e) => setNewCategory(e.target.value)}
                            placeholder="New category"
                            autoFocus
                            className="mt-3 h-11 w-full rounded-xl border border-zinc-200 bg-transparent px-3 text-sm outline-none focus:border-zinc-400 dark:border-zinc-700 dark:focus:border-zinc-500"
                        />
                    )}

                    <div className="mt-5 grid grid-cols-[1fr_auto] gap-2">
                        <input
                            id="date"
                            type="date"
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                            className="h-11 min-w-0 rounded-xl border border-zinc-200 bg-transparent px-3 text-sm outline-none disabled:opacity-60 dark:border-zinc-800"
                            required
                            disabled={isEdit}
                        />
                        <button
                            type="button"
                            aria-expanded={isNoteOpen}
                            onClick={() => setIsNoteOpen((open) => !open)}
                            className="h-11 rounded-full border border-zinc-200 px-4 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                            {description ? "Edit note" : "+ Note"}
                        </button>
                    </div>

                    {isNoteOpen && (
                        <input
                            id="description"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Add a note"
                            className="mt-3 h-11 w-full rounded-xl border border-zinc-200 bg-transparent px-3 text-sm outline-none disabled:opacity-60 dark:border-zinc-800"
                            disabled={isEdit}
                        />
                    )}

                    {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-500">{error}</p>}

                    <button
                        type="submit"
                        disabled={!canSubmit}
                        className={`mt-5 flex h-12 w-full items-center justify-center rounded-xl text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:text-white/50 ${submitColors}`}
                    >
                        {isLoading ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                        ) : !amount.trim() ? (
                            "Enter an amount"
                        ) : !finalCategory ? (
                            "Choose a category"
                        ) : isEdit ? (
                            "Save changes"
                        ) : (
                            "Add transaction"
                        )}
                    </button>
                </form>
            </DialogContent>
        </Dialog>
    );
}
