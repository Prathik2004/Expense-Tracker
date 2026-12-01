"use client";

import { useState, useEffect } from "react";
import api from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { AddGoalModal, type GoalFormData } from "@/components/goals/AddGoalModal";
import { AddLiquidFundModal } from "@/components/liquid-funds/AddLiquidFundModal";
import { GoalDetailsModal } from "@/components/goals/GoalDetailsModal";
import { Loader2, Plus, Target, Trash2, List, AlertTriangle, CheckCircle, Clock, Check, Undo2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";

export default function GoalsPage() {
    const [goals, setGoals] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [editingGoal, setEditingGoal] = useState<GoalFormData | null>(null);
    const [togglingGoalId, setTogglingGoalId] = useState<string | null>(null);
    const [celebration, setCelebration] = useState<"goal" | "invest" | null>(null);

    // Add Liquid Fund Modal state
    const [isAddFundsOpen, setIsAddFundsOpen] = useState(false);
    const [selectedGoal, setSelectedGoal] = useState<any>(null);

    // Details Modal state
    const [isDetailsOpen, setIsDetailsOpen] = useState(false);
    const [selectedDetailsGoal, setSelectedDetailsGoal] = useState<any>(null);

    // Summary state
    const [summary, setSummary] = useState({
        totalTargets: 0,
        totalAllocated: 0,
        stillRequired: 0,
        totalFunded: 0,
        totalWithdrawn: 0,
        totalBalanceAvailable: 0,
        completedGoals: 0,
        inProgressGoals: 0
    });
    const [isSummaryLoading, setIsSummaryLoading] = useState(true);

    useEffect(() => {
        fetchGoals();
        fetchSummary();
    }, []);

    const fetchGoals = async () => {
        try {
            const res = await api.get("/goals");
            setGoals(res.data);
        } catch (err) {
            console.error("Failed to fetch goals", err);
        } finally {
            setIsLoading(false);
        }
    };

    const fetchSummary = async () => {
        try {
            const res = await api.get("/goals/summary");
            setSummary(res.data);
        } catch (err) {
            console.error("Failed to fetch goals summary", err);
        } finally {
            setIsSummaryLoading(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm("Are you sure you want to delete this goal?")) return;
        try {
            await api.delete(`/goals/${id}`);
            setGoals(goals.filter((g) => g._id !== id));
            fetchSummary();
        } catch (err) {
            console.error("Failed to delete goal", err);
        }
    };

    const handleToggleCompleted = async (id: string) => {
        setTogglingGoalId(id);
        try {
            const res = await api.patch(`/goals/${id}/toggle-completed`);
            setGoals(goals.map(g => g._id === id ? { ...g, completed: res.data.completed } : g));
            await Promise.all([fetchGoals(), fetchSummary()]);
            toast.success(res.data.completed ? "Goal marked as complete" : "Goal marked as incomplete");
            if (res.data.completed) {
                setCelebration("goal");
                window.setTimeout(() => setCelebration(null), 4200);
            }
        } catch (err: any) {
            console.error("Failed to toggle goal completion", err);
            toast.error(err.response?.data?.message || "Could not update goal status");
        } finally {
            setTogglingGoalId(null);
        }
    };

    const handleOpenContribute = (goal: any) => {
        setSelectedGoal(goal);
        setIsAddFundsOpen(true);
    };

    const handleOpenDetails = (goal: any) => {
        setSelectedDetailsGoal(goal);
        setIsDetailsOpen(true);
    };

    const handleOpenEdit = (goal: GoalFormData) => {
        setEditingGoal(goal);
        setIsAddOpen(true);
    };

    const handleFundsSuccess = (transactionType?: "INVEST" | "RETURN" | "WITHDRAW") => {
        fetchGoals();
        fetchSummary();
        if (transactionType === "INVEST") {
            setCelebration("invest");
            window.setTimeout(() => setCelebration(null), 1800);
        }
    };

    const formatDate = (dateString: string) => {
        return new Date(dateString).toLocaleDateString("en-IN", {
            year: "numeric",
            month: "long",
            day: "numeric",
        });
    };

    const getStatusConfig = (status: string) => {
        switch (status) {
            case 'FUNDED':
                return { icon: CheckCircle, color: 'text-emerald-600 dark:text-emerald-500', bg: 'bg-emerald-100 dark:bg-emerald-900/30', label: 'FUNDED' };
            case 'OVERDUE':
                return { icon: AlertTriangle, color: 'text-red-600 dark:text-red-500', bg: 'bg-red-100 dark:bg-red-900/30', label: 'OVERDUE' };
            case 'SET_TARGET':
                return { icon: Clock, color: 'text-amber-600 dark:text-amber-500', bg: 'bg-amber-100 dark:bg-amber-900/30', label: 'SET TARGET' };
            case 'IN_PROGRESS':
            default:
                return { icon: Clock, color: 'text-blue-600 dark:text-blue-500', bg: 'bg-blue-100 dark:bg-blue-900/30', label: 'IN PROGRESS' };
        }
    };

    const targetAmount = summary.totalTargets ?? 0;
    const fundedAmount = summary.totalFunded ?? 0;
    const remainingAmount = summary.stillRequired ?? 0;
    const fundingProgress = targetAmount > 0
        ? Math.min(100, (fundedAmount / targetAmount) * 100)
        : 0;

    return (
        <div className="space-y-6">
            <AnimatePresence>
                {celebration === "goal" && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] pointer-events-none overflow-hidden bg-emerald-950/20 backdrop-blur-[2px]"
                    >
                        {Array.from({ length: 36 }).map((_, index) => (
                            <motion.span
                                key={index}
                                initial={{ x: "50vw", y: "45vh", opacity: 1, scale: 0 }}
                                animate={{
                                    x: `${(index * 37) % 110 - 5}vw`,
                                    y: `${(index * 61) % 105}vh`,
                                    rotate: index * 47,
                                    opacity: 0,
                                    scale: 1
                                }}
                                transition={{ duration: 2.8, ease: "easeOut", delay: (index % 6) * 0.04 }}
                                className={`absolute h-3 w-2 rounded-sm ${["bg-emerald-400", "bg-yellow-300", "bg-sky-400", "bg-pink-400"][index % 4]}`}
                            />
                        ))}
                        <motion.div
                            initial={{ opacity: 0, scale: 0.7, y: 20 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white px-8 py-6 text-center shadow-2xl dark:bg-zinc-900"
                        >
                            <div className="mb-2 text-4xl">🎉</div>
                            <h2 className="text-2xl font-bold text-emerald-600">Goal completed!</h2>
                            <p className="mt-1 text-sm text-zinc-500">You achieved something important.</p>
                        </motion.div>
                    </motion.div>
                )}
                {celebration === "invest" && (
                    <motion.div
                        initial={{ opacity: 0, y: 24, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 12, scale: 0.95 }}
                        className="fixed bottom-24 left-1/2 z-[100] -translate-x-1/2 rounded-full bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-xl md:bottom-8"
                    >
                        ✨ Investment added to your goal
                    </motion.div>
                )}
            </AnimatePresence>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Financial Goals</h1>
                    <p className="text-zinc-500 dark:text-zinc-400 mt-1">
                        Track your savings targets.
                    </p>
                </div>
                <Button className="self-start sm:self-auto" onClick={() => { setEditingGoal(null); setIsAddOpen(true); }}>
                    <Plus className="w-4 h-4 mr-2" />
                    Add Goal
                </Button>
            </div>

            {/* Summary Cards */}
            {!isSummaryLoading && (
                <>
                    <section className="relative overflow-hidden rounded-2xl border border-violet-200/70 bg-gradient-to-br from-violet-50 via-white to-indigo-50 p-5 shadow-sm dark:border-violet-900/50 dark:from-[#211b31] dark:via-zinc-900 dark:to-[#171a2a] sm:p-6">
                        <div className="absolute -right-12 -top-16 h-48 w-48 rounded-full bg-violet-400/10 blur-3xl" />
                        <div className="relative">
                            <div>
                                <p className="text-[13px] text-zinc-500 dark:text-zinc-400">Total goal target</p>
                                <p className="mt-1 text-[32px] font-bold leading-tight tracking-tight sm:text-4xl">
                                    ₹{targetAmount.toLocaleString('en-IN')}
                                </p>
                                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                                    Across {goals.length} {goals.length === 1 ? "goal" : "goals"}
                                </p>
                            </div>

                            <div className="mt-5">
                                <div className="mb-2 flex items-center justify-between text-xs">
                                    <span className="text-zinc-500 dark:text-zinc-400">Overall funded</span>
                                    <span className="font-semibold text-violet-600 dark:text-violet-300">
                                        {fundingProgress.toFixed(0)}%
                                    </span>
                                </div>
                                <div
                                    className="h-2 overflow-hidden rounded-full bg-violet-100 dark:bg-zinc-800"
                                    role="progressbar"
                                    aria-label="Overall goal funding progress"
                                    aria-valuenow={Math.round(fundingProgress)}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                >
                                    <div
                                        className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500 transition-[width]"
                                        style={{ width: `${fundingProgress}%` }}
                                    />
                                </div>
                            </div>

                            <div className="mt-5 grid grid-cols-2 border-t border-violet-200/70 pt-4 dark:border-zinc-700/70">
                                <div className="min-w-0 pr-3">
                                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Funded</p>
                                    <p className="mt-1 truncate text-sm font-semibold text-violet-600 dark:text-violet-300">
                                        ₹{fundedAmount.toLocaleString('en-IN')}
                                    </p>
                                </div>
                                <div className="min-w-0 border-l border-violet-200/70 pl-3 dark:border-zinc-700/70">
                                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Still required</p>
                                    <p className="mt-1 truncate text-sm font-semibold text-amber-600 dark:text-amber-300">
                                        ₹{remainingAmount.toLocaleString('en-IN')}
                                    </p>
                                </div>
                            </div>
                        </div>
                    </section>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <Card className="border-zinc-200/70 bg-white/80 shadow-sm dark:border-zinc-800 dark:bg-[#151517]">
                            <CardHeader className="pb-2">
                                <CardTitle className="text-sm font-medium text-zinc-500">Total Withdrawn</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <div className="text-2xl font-bold text-orange-600 dark:text-orange-500">₹{(summary.totalWithdrawn ?? 0).toLocaleString('en-IN')}</div>
                            </CardContent>
                        </Card>
                        <Card className="border-zinc-200/70 bg-white/80 shadow-sm dark:border-zinc-800 dark:bg-[#151517]">
                            <CardHeader className="pb-2">
                                <CardTitle className="text-sm font-medium text-zinc-500">Balance Available</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <div className="text-2xl font-bold text-blue-600 dark:text-blue-500">₹{(summary.totalBalanceAvailable ?? 0).toLocaleString('en-IN')}</div>
                            </CardContent>
                        </Card>
                        <Card className="border-zinc-200/70 bg-white/80 shadow-sm dark:border-zinc-800 dark:bg-[#151517]">
                            <CardHeader className="pb-2">
                                <CardTitle className="text-sm font-medium text-zinc-500">Status</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <div className="space-y-1 text-sm">
                                    <div><span className="font-semibold">{summary.completedGoals}</span> Completed</div>
                                    <div><span className="font-semibold">{summary.inProgressGoals}</span> In Progress</div>
                                </div>
                            </CardContent>
                        </Card>
                    </div>
                </>
            )}

            {isLoading ? (
                <div className="flex h-40 items-center justify-center">
                    <Loader2 className="w-8 h-8 animate-spin text-primary" />
                </div>
            ) : goals.length === 0 ? (
                <Card className="flex flex-col items-center justify-center p-12 text-center border-dashed">
                    <Target className="w-12 h-12 text-zinc-300 dark:text-zinc-700 mb-4" />
                    <h3 className="text-lg font-medium">No goals yet</h3>
                    <p className="text-zinc-500 dark:text-zinc-400 mt-1 mb-4">
                        Set your first savings target to stay on track.
                    </p>
                    <Button onClick={() => setIsAddOpen(true)} variant="outline">
                        Create Goal
                    </Button>
                </Card>
            ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {goals.map((goal) => {
                        const percent = goal.progress !== null && goal.progress !== undefined
                            ? Math.min(100, goal.progress * 100)
                            : 0;
                        const isCompleted = goal.completed;
                        const goalName = goal.title || goal.name;
                        const statusConfig = getStatusConfig(goal.status);
                        const StatusIcon = statusConfig.icon;

                        return (
                            <Card
                                key={goal._id}
                                className={`border-zinc-200/70 bg-white/80 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md dark:border-zinc-800 dark:bg-[#151517] ${
                                    isCompleted ? "border-emerald-500/50 bg-emerald-50/50 dark:bg-emerald-950/20" : ""
                                }`}
                            >
                                <CardHeader className="pb-2">
                                    <div className="flex justify-between items-start">
                                        <CardTitle className="text-lg font-semibold">{goalName}</CardTitle>
                                        <div className="flex items-center gap-2">
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon-sm"
                                                onClick={() => handleOpenEdit(goal)}
                                                className="text-zinc-400 hover:text-primary"
                                                aria-label={`Edit ${goalName}`}
                                                title="Edit goal"
                                            >
                                                <Pencil className="h-4 w-4" />
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon-sm"
                                                onClick={() => handleDelete(goal._id)}
                                                className="text-zinc-400 hover:text-destructive"
                                                aria-label={`Delete ${goalName}`}
                                                title="Delete goal"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 mt-1">
                                        <CardDescription>
                                            By {formatDate(goal.deadline)}
                                        </CardDescription>
                                        <span
                                            className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${statusConfig.bg} ${statusConfig.color}`}
                                        >
                                            <StatusIcon className="w-3 h-3 mr-1" />
                                            {statusConfig.label}
                                        </span>
                                    </div>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <div>
                                        <div className="flex justify-between text-sm font-medium mb-1.5">
                                            <span className={isCompleted ? "text-emerald-600 dark:text-emerald-500" : ""}>
                                                ₹{(goal.totalFunded ?? 0).toLocaleString('en-IN')}
                                            </span>
                                            <span className="text-zinc-500">
                                                ₹{(goal.targetAmount ?? 0).toLocaleString('en-IN')}
                                            </span>
                                        </div>
                                        <div className="flex justify-between text-xs text-zinc-500 mb-1">
                                            <span>Remaining: ₹{(goal.stillRequired ?? 0).toLocaleString('en-IN')}</span>
                                            <span>{percent.toFixed(0)}%</span>
                                        </div>
                                        <Progress value={percent} className="h-2" />
                                    </div>
                                    <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                                        <div className="grid grid-cols-3 gap-2 text-xs">
                                            <div>
                                                <p className="text-zinc-500 mb-1">Withdrawn</p>
                                                <p className="font-semibold">₹{(goal.withdrawn ?? 0).toLocaleString('en-IN')}</p>
                                            </div>
                                            <div>
                                                <p className="text-zinc-500 mb-1">Balance</p>
                                                <p className={`font-semibold ${goal.balanceAvailable < 0 ? 'text-red-600 dark:text-red-500' : ''}`}>
                                                    ₹{(goal.balanceAvailable ?? 0).toLocaleString('en-IN')}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-zinc-500 mb-1">Status</p>
                                                <p className={`font-semibold ${isCompleted ? 'text-emerald-600 dark:text-emerald-500' : ''}`}>
                                                    {isCompleted ? '✓ Done' : 'Active'}
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                </CardContent>
                                <CardFooter className="flex gap-2">
                                    <Button
                                        className="flex-1"
                                        variant="outline"
                                        onClick={() => handleOpenDetails(goal)}
                                    >
                                        <List className="w-4 h-4 mr-2" />
                                        Details
                                    </Button>
                                    <Button
                                        className="flex-1"
                                        variant={isCompleted ? "secondary" : "default"}
                                        onClick={() => handleOpenContribute(goal)}
                                        disabled={isCompleted}
                                    >
                                        {isCompleted ? "Funded 🎉" : "Add Funds"}
                                    </Button>
                                    <Button
                                        className="px-3"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => handleToggleCompleted(goal._id)}
                                        disabled={togglingGoalId === goal._id}
                                        title={isCompleted ? "Mark as incomplete" : "Mark as complete"}
                                    >
                                        {togglingGoalId === goal._id ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : isCompleted ? (
                                            <Undo2 className="h-4 w-4" />
                                        ) : (
                                            <Check className="h-4 w-4" />
                                        )}
                                    </Button>
                                </CardFooter>
                            </Card>
                        );
                    })}
                </div>
            )}

            <AddGoalModal
                isOpen={isAddOpen}
                onClose={() => setIsAddOpen(false)}
                onSuccess={() => { fetchGoals(); fetchSummary(); }}
                goal={editingGoal}
            />

            <AddLiquidFundModal
                isOpen={isAddFundsOpen}
                onClose={() => setIsAddFundsOpen(false)}
                onSuccess={handleFundsSuccess}
                goal={selectedGoal}
            />

            <GoalDetailsModal
                isOpen={isDetailsOpen}
                onClose={() => setIsDetailsOpen(false)}
                goal={selectedDetailsGoal}
                onSuccess={() => { fetchGoals(); fetchSummary(); }}
            />
        </div>
    );
}