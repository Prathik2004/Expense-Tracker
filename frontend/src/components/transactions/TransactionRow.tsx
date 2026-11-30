"use client";

import { useRef, useState } from "react";
import { motion, useAnimation, PanInfo } from "framer-motion";
import { ArrowDownLeft, ArrowUpRight, Copy, Pencil, Trash2 } from "lucide-react";

import { hapticLight, hapticWarning } from "@/lib/haptic";

interface TransactionRowProps {
    transaction: {
        _id: string;
        date: string;
        type: "income" | "expense" | "investment";
        amount: number;
        category: string;
        description?: string;
    };
    onDelete: (id: string) => void;
    onCopy: (transaction: TransactionRowProps["transaction"]) => void;
    onEdit: (transaction: TransactionRowProps["transaction"]) => void;
}

export function TransactionRow({ transaction, onDelete, onCopy, onEdit }: TransactionRowProps) {
    const controls = useAnimation();
    const isDragging = useRef(false);
    const [isExpanded, setIsExpanded] = useState(false);

    const handleDragStart = () => {
        isDragging.current = true;
    };

    const handleDragEnd = async (info: PanInfo) => {
        const threshold = 60; // Lower threshold for better mobile feel
        if (info.offset.x < -threshold) {
            // Swipe Left -> Delete
            hapticWarning();
            onDelete(transaction._id);
        } else if (info.offset.x > threshold) {
            // Swipe Right -> Copy
            hapticLight();
            onCopy(transaction);
        }

        // Always snap back
        await controls.start({ x: 0 });

        // Small delay to prevent tap event from firing
        setTimeout(() => {
            isDragging.current = false;
        }, 100);
    };

    const handleTap = () => {
        if (!isDragging.current) {
            setIsExpanded((expanded) => !expanded);
        }
    };

    return (
        <div className="relative overflow-hidden border-b border-zinc-100 bg-zinc-50 last:border-0 dark:border-zinc-800 dark:bg-zinc-900/50">
            {/* Background Actions */}
            <div className="absolute inset-x-0 top-0 flex h-[68px] items-center justify-between px-6">
                <div className="flex items-center text-blue-500">
                    <Copy className="w-5 h-5 mr-2" />
                    <span className="text-xs font-bold uppercase tracking-wider">Copy</span>
                </div>
                <div className="flex items-center text-rose-500">
                    <span className="text-xs font-bold uppercase tracking-wider mr-2">Delete</span>
                    <Trash2 className="w-5 h-5" />
                </div>
            </div>

            {/* Foreground Content */}
            <motion.div
                drag="x"
                dragConstraints={{ left: -100, right: 100 }}
                dragElastic={0.1}
                onDragStart={handleDragStart}
                onDragEnd={(_, info) => handleDragEnd(info)}
                animate={controls}
                role="button"
                tabIndex={0}
                aria-label={`${transaction.description || transaction.category} actions`}
                aria-expanded={isExpanded}
                onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        handleTap();
                    }
                }}
                className="relative z-10 flex min-h-[68px] cursor-pointer items-center gap-3 bg-white px-3 py-3 touch-pan-y dark:bg-zinc-900/70"
                onTap={handleTap}
            >
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    transaction.type === 'expense'
                        ? 'bg-rose-50 text-rose-500 dark:bg-rose-950/40 dark:text-rose-400'
                        : transaction.type === 'income'
                            ? 'bg-emerald-50 text-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-400'
                            : 'bg-violet-50 text-violet-500 dark:bg-violet-950/40 dark:text-violet-400'
                }`}>
                    {transaction.type === "income" ? (
                        <ArrowDownLeft className="h-[18px] w-[18px]" />
                    ) : (
                        <ArrowUpRight className={`h-[18px] w-[18px] ${transaction.type === "expense" ? "rotate-90" : "-rotate-90"}`} />
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold leading-5">
                        {transaction.description || transaction.category}
                    </div>
                    <div className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">{transaction.category}</div>
                </div>
                <div className={`shrink-0 text-[15px] font-semibold ${transaction.type === 'expense' ? 'text-zinc-900 dark:text-zinc-100' :
                    transaction.type === 'income' ? 'text-emerald-600' :
                        'text-violet-600 dark:text-violet-400'
                    }`}>
                    {transaction.type === 'expense' ? '−' : '+'}₹{transaction.amount.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                </div>
            </motion.div>
            {isExpanded && (
                <div className="relative z-10 grid grid-cols-3 gap-2 bg-white px-3 pb-3 dark:bg-zinc-900/70">
                    <button
                        type="button"
                        onClick={() => { setIsExpanded(false); onEdit(transaction); }}
                        className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 text-xs font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                    </button>
                    <button
                        type="button"
                        onClick={() => { setIsExpanded(false); onCopy(transaction); }}
                        className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 text-xs font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                    </button>
                    <button
                        type="button"
                        onClick={() => { setIsExpanded(false); onDelete(transaction._id); }}
                        className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-rose-950/30 text-xs font-semibold text-rose-500 dark:text-rose-400"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                    </button>
                </div>
            )}
        </div>
    );
}
