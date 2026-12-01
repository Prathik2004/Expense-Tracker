"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle
} from "@/components/ui/dialog";
import { Loader2, X } from "lucide-react";

export interface GoalFormData {
    _id: string;
    title?: string;
    name?: string;
    targetAmount: number;
    deadline: string;
}

interface AddGoalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
    goal?: GoalFormData | null;
}

export function AddGoalModal({ isOpen, onClose, onSuccess, goal = null }: AddGoalProps) {
    const [name, setName] = useState("");
    const [targetAmount, setTargetAmount] = useState("");
    const [deadline, setDeadline] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (!isOpen) return;
        setName(goal?.title || goal?.name || "");
        setTargetAmount(goal ? String(goal.targetAmount) : "");
        setDeadline(goal?.deadline ? new Date(goal.deadline).toISOString().slice(0, 10) : "");
        setError("");
    }, [goal, isOpen]);

    const canSubmit = Boolean(name.trim() && targetAmount && deadline && !isLoading);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name || !targetAmount || !deadline) {
            setError("Please fill all required fields");
            return;
        }

        setIsLoading(true);
        setError("");

        try {
            const goalData = {
                title: name,
                targetAmount: parseFloat(targetAmount),
                deadline: new Date(deadline).toISOString()
            };
            if (goal) {
                await api.patch(`/goals/${goal._id}`, goalData);
            } else {
                await api.post("/goals", goalData);
            }
            onSuccess();
            onClose();
            // Reset form
            setName("");
            setTargetAmount("");
            setDeadline("");
        } catch (err: unknown) {
            const message = (() => {
                if (typeof err !== "object" || err === null || !("response" in err)) return undefined;
                const { response } = err;
                if (!response || typeof response !== "object" || !("data" in response)) return undefined;
                const { data } = response;
                if (!data || typeof data !== "object" || !("message" in data)) return undefined;
                return typeof data.message === "string" ? data.message : undefined;
            })();
            setError(message || `Failed to ${goal ? "update" : "add"} goal`);
        } finally {
            setIsLoading(false);
        }
    };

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
                                {goal ? "Edit goal" : "New goal"}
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
                    <label htmlFor="goal-name" className="text-[11px] font-bold tracking-[0.08em] text-zinc-500">
                        GOAL NAME
                    </label>
                    <input
                        id="goal-name"
                        placeholder="e.g. Emergency fund"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="mt-2 h-11 w-full rounded-xl border border-zinc-200 bg-transparent px-3 text-sm outline-none transition focus:border-emerald-500 dark:border-zinc-800 dark:focus:border-emerald-500"
                        required
                    />

                    <div className="my-6 flex flex-col items-center">
                        <label htmlFor="goal-target" className="text-xs text-zinc-500 dark:text-zinc-400">
                            TARGET AMOUNT
                        </label>
                        <div className="mt-1 flex items-center gap-2">
                            <span className="text-[30px] text-zinc-400">₹</span>
                            <input
                                id="goal-target"
                                type="number"
                                inputMode="decimal"
                                placeholder="0"
                                value={targetAmount}
                                onChange={(e) => setTargetAmount(e.target.value)}
                                className="w-44 bg-transparent text-center text-[40px] font-semibold leading-none outline-none placeholder:text-zinc-400 dark:placeholder:text-zinc-600"
                                required
                                min="1"
                                step="0.01"
                            />
                        </div>
                    </div>

                    <label htmlFor="goal-deadline" className="text-[11px] font-bold tracking-[0.08em] text-zinc-500">
                        TARGET DEADLINE
                    </label>
                    <input
                        id="goal-deadline"
                        type="date"
                        value={deadline}
                        onChange={(e) => setDeadline(e.target.value)}
                        className="mt-2 h-11 w-full rounded-xl border border-zinc-200 bg-transparent px-3 text-sm outline-none focus:border-emerald-500 dark:border-zinc-800 dark:focus:border-emerald-500"
                        required
                    />
                    {goal && (
                        <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                            Amount still required updates automatically from your funded balance.
                        </p>
                    )}

                    {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-500">{error}</p>}

                    <button
                        type="submit"
                        disabled={!canSubmit}
                        className="mt-5 flex h-12 w-full items-center justify-center rounded-xl bg-emerald-700 text-sm font-semibold text-white transition hover:bg-emerald-600 disabled:cursor-not-allowed disabled:bg-emerald-950/70 disabled:text-white/50"
                    >
                        {isLoading ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                        ) : goal ? (
                            "Save changes"
                        ) : (
                            "Create goal"
                        )}
                    </button>
                </form>
            </DialogContent>
        </Dialog>
    );
}