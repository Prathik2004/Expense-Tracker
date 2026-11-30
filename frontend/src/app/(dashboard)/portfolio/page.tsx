"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import api from "@/lib/api";
import {
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  PieChart,
  Plus,
  RefreshCw,
} from "lucide-react";
import { AddTransactionModal } from "@/components/transactions/AddTransactionModal";

interface Holding {
  category: string;
  amount: number;
}

interface PortfolioSummary {
  totalInvested: number;
  portfolioValue: number;
  holdings: Holding[];
}

interface IndmoneySyncedHolding {
  label: string;
  investmentCode?: string;
  broker?: string;
  quantity?: number;
  unitPrice?: number;
  marketValueInr?: number;
  investedAmountInr?: number;
  currentValueUsd?: number;
  investedValueUsd?: number;
}

interface IndmoneySyncedAsset {
  assetType: string;
  dataAvailable: boolean;
  responseShape?: string;
  allocationValueInr?: number;
  totalValueInr?: number;
  investedInr?: number;
  totalValueUsd?: number;
  investedUsd?: number;
  holdings: IndmoneySyncedHolding[];
}

interface IndmoneySnapshot {
  syncedAt: string;
  assets: IndmoneySyncedAsset[];
  portfolioValueInr?: number;
  investedInr?: number;
  returnInr?: number;
}

const INVESTMENT_DRAFT = { type: "investment" as const };

function getAssetTypeLabel(assetType: string): string {
  const labels: Record<string, string> = {
    IND_STOCK: "Indian Stocks",
    US_STOCK: "US Stocks",
    MF: "Mutual Funds",
    SA: "Savings Account",
    EPF: "Employee Provident Fund",
    NPS: "National Pension System",
    FD: "Fixed Deposits",
    RE: "Real Estate",
    AIF: "Alternative Investment Funds",
    PPF: "Public Provident Fund",
  };
  return labels[assetType] ?? assetType.replaceAll("_", " ");
}

function getAssetRoi(asset: IndmoneySyncedAsset): number | undefined {
  if (asset.totalValueInr !== undefined && asset.investedInr !== undefined) {
    return asset.investedInr > 0
      ? ((asset.totalValueInr - asset.investedInr) / asset.investedInr) * 100
      : undefined;
  }
  if (asset.totalValueUsd !== undefined && asset.investedUsd !== undefined) {
    return asset.investedUsd > 0
      ? ((asset.totalValueUsd - asset.investedUsd) / asset.investedUsd) * 100
      : undefined;
  }

  let totalValue = 0;
  let invested = 0;
  let hasMatchingCurrency = false;
  for (const holding of asset.holdings) {
    if (
      holding.marketValueInr !== undefined &&
      holding.investedAmountInr !== undefined
    ) {
      totalValue += holding.marketValueInr;
      invested += holding.investedAmountInr;
      hasMatchingCurrency = true;
    } else if (
      holding.currentValueUsd !== undefined &&
      holding.investedValueUsd !== undefined
    ) {
      totalValue += holding.currentValueUsd;
      invested += holding.investedValueUsd;
      hasMatchingCurrency = true;
    }
  }

  return hasMatchingCurrency && invested > 0
    ? ((totalValue - invested) / invested) * 100
    : undefined;
}

export default function PortfolioPage() {
  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [indmoneySnapshot, setIndmoneySnapshot] =
    useState<IndmoneySnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isInvestmentModalOpen, setIsInvestmentModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [error, setError] = useState("");
  const [indmoneyError, setIndmoneyError] = useState("");

  const fetchData = async () => {
    setIsLoading(true);
    setError("");
    setIndmoneyError("");
    try {
      const summaryRes = await api.get<PortfolioSummary>("/portfolio");
      setSummary(summaryRes.data);
    } catch (err) {
      console.error("Failed to fetch portfolio data", err);
      setError("Portfolio data could not be loaded. Please try again.");
    }

    try {
      const response = await api.get<IndmoneySnapshot | null>(
        "/integrations/indmoney/snapshot",
      );
      setIndmoneySnapshot(response.data);
    } catch (err) {
      console.error("Failed to fetch INDmoney portfolio snapshot", err);
      setIndmoneySnapshot(null);
      setIndmoneyError(
        "INDmoney synced values could not be loaded. Check the integration connection and try again.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const syncPortfolio = async () => {
    setIsSyncing(true);
    setIndmoneyError("");
    try {
      await api.post("/integrations/indmoney/sync");
      await fetchData();
    } catch (err) {
      console.error("Failed to sync INDmoney portfolio", err);
      setIndmoneyError(
        "INDmoney sync failed. Check the integration connection and try again.",
      );
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    void fetchData();
    const handleSync = () => {
      void fetchData();
    };
    window.addEventListener("sync_transactions", handleSync);
    return () => window.removeEventListener("sync_transactions", handleSync);
  }, []);

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 2,
      minimumFractionDigits: 0,
    }).format(amount);

  const formatUsd = (amount: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 2,
      minimumFractionDigits: 0,
    }).format(amount);

  if (isLoading && !summary) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-500" />
      </div>
    );
  }

  const holdings = summary?.holdings || [];
  const hasSyncedValuation = indmoneySnapshot?.portfolioValueInr !== undefined;
  const totalInvested = hasSyncedValuation
    ? (indmoneySnapshot?.investedInr ?? 0)
    : (summary?.totalInvested ?? 0);
  const portfolioValue =
    indmoneySnapshot?.portfolioValueInr ?? summary?.portfolioValue ?? 0;
  const hasValuation = portfolioValue > 0;
  const hasReturn = hasValuation && totalInvested > 0;
  const absoluteGain = hasReturn
    ? (indmoneySnapshot?.returnInr ?? portfolioValue - totalInvested)
    : 0;
  const roi = hasReturn ? (absoluteGain / totalInvested) * 100 : 0;
  const hasSyncedAllocation = Boolean(
    indmoneySnapshot?.assets.some(
      (asset) => asset.allocationValueInr !== undefined,
    ),
  );
  const allocationHoldings = hasSyncedAllocation
    ? (indmoneySnapshot?.assets ?? []).flatMap((asset) =>
        asset.allocationValueInr !== undefined
          ? [
              {
                category: getAssetTypeLabel(asset.assetType),
                amount: asset.allocationValueInr,
              },
            ]
          : [],
      )
    : holdings;
  const totalAllocation = allocationHoldings.reduce(
    (total, holding) => total + holding.amount,
    0,
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-24 md:pb-8">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">
            Portfolio
          </h1>
          <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
            Your investments at a glance
          </p>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      <section className="order-2 overflow-hidden rounded-2xl border border-emerald-200/70 bg-white shadow-sm dark:border-emerald-900/50 dark:bg-zinc-900/70">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <h2 className="text-base font-semibold">
              INDmoney synced holdings
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Read-only values · kept separate from your manual portfolio totals
            </p>
          </div>
          <Link
            href="/settings/integrations"
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
          >
            Manage sync
          </Link>
        </div>
        <div className="border-t border-zinc-100 px-4 py-4 dark:border-zinc-800">
          {indmoneyError ? (
            <p
              role="alert"
              className="text-sm text-rose-600 dark:text-rose-300"
            >
              {indmoneyError}
            </p>
          ) : !indmoneySnapshot ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              No INDmoney snapshot yet. Connect INDmoney and choose Sync Now to
              fetch your holdings.
            </p>
          ) : indmoneySnapshot.assets.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              The latest sync did not return any asset categories.
            </p>
          ) : (
            <>
              <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
                Last synced{" "}
                {new Date(indmoneySnapshot.syncedAt).toLocaleString()}
              </p>
              <div className="grid gap-3">
                {indmoneySnapshot.assets.map((asset) => {
                  const roi = getAssetRoi(asset);
                  return (
                    <details
                      key={asset.assetType}
                      className="group overflow-hidden rounded-xl border border-zinc-200/80 dark:border-zinc-700"
                    >
                      <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_minmax(92px,auto)_minmax(52px,auto)_16px] items-center gap-3 p-3 [&::-webkit-details-marker]:hidden">
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold">
                            {getAssetTypeLabel(asset.assetType)}
                          </h3>
                          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                            {asset.holdings.length}{" "}
                            {asset.holdings.length === 1
                              ? "holding"
                              : "holdings"}
                          </p>
                        </div>
                        <div className="min-w-0 text-right">
                          <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                            Current value
                          </p>
                          {asset.totalValueInr !== undefined && (
                            <p className="whitespace-nowrap text-xs font-semibold sm:text-sm">
                              {isVisible
                                ? formatCurrency(asset.totalValueInr)
                                : "••••••"}
                            </p>
                          )}
                          {asset.totalValueUsd !== undefined && (
                            <p className="mt-0.5 whitespace-nowrap text-[11px] text-zinc-500 dark:text-zinc-400">
                              {isVisible
                                ? formatUsd(asset.totalValueUsd)
                                : "••••••"}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                            ROI
                          </p>
                          <p
                            className={`whitespace-nowrap text-xs font-medium ${
                              roi === undefined
                                ? "text-zinc-500 dark:text-zinc-400"
                                : roi >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {isVisible && roi !== undefined
                              ? `${roi >= 0 ? "+" : ""}${roi.toFixed(2)}%`
                              : isVisible
                                ? "—"
                                : "••••"}
                          </p>
                        </div>
                        <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="border-t border-zinc-100 dark:border-zinc-800">
                        {(asset.investedInr !== undefined ||
                          asset.investedUsd !== undefined) && (
                          <div className="grid grid-cols-[minmax(0,1fr)_minmax(92px,auto)_minmax(52px,auto)_16px] items-center gap-3 px-3 py-2.5 text-xs">
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Invested
                            </span>
                            <span className="text-right font-semibold">
                              {asset.investedInr !== undefined &&
                                (isVisible
                                  ? formatCurrency(asset.investedInr)
                                  : "••••••")}
                              {asset.investedInr !== undefined &&
                                asset.investedUsd !== undefined &&
                                " · "}
                              {asset.investedUsd !== undefined &&
                                (isVisible
                                  ? formatUsd(asset.investedUsd)
                                  : "••••••")}
                            </span>
                            <span />
                            <span />
                          </div>
                        )}
                        {asset.holdings.length > 0 ? (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[520px] table-fixed text-left text-xs">
                              <thead>
                                <tr className="border-t border-zinc-100 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                                  <th className="w-[46%] px-3 py-2 font-medium">
                                    Holding
                                  </th>
                                  <th className="w-[27%] px-3 py-2 text-right font-medium">
                                    Invested
                                  </th>
                                  <th className="w-[27%] px-3 py-2 text-right font-medium">
                                    Current value
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {asset.holdings
                                  .slice(0, 20)
                                  .map((holding, index) => (
                                    <tr
                                      key={`${asset.assetType}-${holding.investmentCode ?? holding.label}-${index}`}
                                      className="border-t border-zinc-100 dark:border-zinc-800"
                                    >
                                      <td className="px-3 py-2.5">
                                        <p className="truncate font-medium">
                                          {holding.label}
                                        </p>
                                        {holding.broker && (
                                          <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                                            {holding.broker}
                                          </p>
                                        )}
                                      </td>
                                      <td className="px-3 py-2.5 text-right font-semibold">
                                        {holding.investedAmountInr !==
                                        undefined ? (
                                          <p>
                                            {isVisible
                                              ? formatCurrency(
                                                  holding.investedAmountInr,
                                                )
                                              : "••••••"}
                                          </p>
                                        ) : holding.investedValueUsd !==
                                          undefined ? (
                                          <p>
                                            {isVisible
                                              ? formatUsd(
                                                  holding.investedValueUsd,
                                                )
                                              : "••••••"}
                                          </p>
                                        ) : (
                                          "—"
                                        )}
                                      </td>
                                      <td className="px-3 py-2.5 text-right font-semibold">
                                        {holding.marketValueInr !==
                                        undefined ? (
                                          <p>
                                            {isVisible
                                              ? formatCurrency(
                                                  holding.marketValueInr,
                                                )
                                              : "••••••"}
                                          </p>
                                        ) : holding.currentValueUsd !==
                                          undefined ? (
                                          <p>
                                            {isVisible
                                              ? formatUsd(
                                                  holding.currentValueUsd,
                                                )
                                              : "••••••"}
                                          </p>
                                        ) : (
                                          "—"
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                            {asset.holdings.length > 20 && (
                              <p className="border-t border-zinc-100 px-3 py-2 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                                Showing 20 of {asset.holdings.length} holdings.
                              </p>
                            )}
                          </div>
                        ) : !asset.dataAvailable ? (
                          <p className="px-3 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                            INDmoney returned a response format that could not
                            be displayed.
                            {asset.responseShape && (
                              <span className="mt-1 block text-[11px] opacity-80">
                                Response shape: {asset.responseShape}
                              </span>
                            )}
                          </p>
                        ) : asset.totalValueInr === undefined &&
                          asset.totalValueUsd === undefined ? (
                          <p className="px-3 py-2.5 text-xs text-zinc-500 dark:text-zinc-400">
                            No holdings or category value returned.
                          </p>
                        ) : null}
                      </div>
                    </details>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </section>

      <section className="order-1 relative overflow-hidden rounded-2xl border border-violet-200/70 bg-gradient-to-br from-violet-50 via-white to-indigo-50 p-5 shadow-sm dark:border-violet-900/50 dark:from-[#211b31] dark:via-zinc-900 dark:to-[#171a2a] sm:p-6">
        <div className="absolute -right-12 -top-16 h-48 w-48 rounded-full bg-violet-400/10 blur-3xl" />
        <div className="relative">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[13px] text-zinc-500 dark:text-zinc-400">
                Portfolio value
              </p>
              <p className="mt-1 text-[32px] font-bold leading-tight tracking-tight sm:text-4xl">
                {isVisible
                  ? hasValuation
                    ? formatCurrency(portfolioValue)
                    : "Not set"
                  : "••••••"}
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {hasValuation
                  ? hasSyncedValuation
                    ? "Based on latest INDmoney sync"
                    : "Last updated valuation"
                  : "Set a valuation to see your returns"}
              </p>
            </div>
            <button
              type="button"
              aria-label={
                isVisible ? "Hide portfolio values" : "Show portfolio values"
              }
              onClick={() => setIsVisible((visible) => !visible)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 bg-white/70 text-zinc-500 hover:bg-white dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {isVisible ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="my-5 h-px bg-zinc-200/80 dark:bg-zinc-700/70" />

          <div className="grid grid-cols-3">
            <div className="min-w-0 pr-2">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Invested
              </p>
              <p className="mt-1 truncate text-sm font-semibold text-violet-600 dark:text-violet-300">
                {isVisible ? formatCurrency(totalInvested) : "••••••"}
              </p>
            </div>
            <div className="min-w-0 border-l border-zinc-200/80 px-3 dark:border-zinc-700/70">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Return</p>
              <p
                className={`mt-1 truncate text-sm font-semibold ${!hasReturn || roi >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
              >
                {isVisible
                  ? hasReturn
                    ? `${absoluteGain >= 0 ? "+" : "−"}${formatCurrency(Math.abs(absoluteGain))}`
                    : "—"
                  : "••••••"}
              </p>
            </div>
            <div className="min-w-0 border-l border-zinc-200/80 pl-3 sm:pl-4 dark:border-zinc-700/70">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">ROI</p>
              <p
                className={`mt-1 truncate text-sm font-semibold ${!hasReturn || roi >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
              >
                {isVisible && hasReturn
                  ? `${roi >= 0 ? "+" : ""}${roi.toFixed(2)}%`
                  : isVisible
                    ? "—"
                    : "•••"}
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void syncPortfolio()}
              disabled={isSyncing}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-600 px-3.5 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSyncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {isSyncing ? "Syncing..." : "Update value"}
            </button>
            <button
              type="button"
              onClick={() => setIsInvestmentModalOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white/70 px-3.5 text-sm font-semibold text-zinc-700 transition hover:bg-white dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Plus className="h-4 w-4" />
              Add investment
            </button>
          </div>
        </div>
      </section>

      <div className="order-3 grid gap-4">
        <section className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="flex items-center justify-between gap-3 px-4 py-4">
            <div>
              <h2 className="text-base font-semibold">Asset allocation</h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                {hasSyncedAllocation
                  ? "Based on latest INDmoney values, converted to INR"
                  : "Based on recorded investment amounts"}
              </p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/40 dark:text-violet-300">
              <PieChart className="h-4 w-4" />
            </div>
          </div>
          <div className="space-y-4 border-t border-zinc-100 px-4 py-4 dark:border-zinc-800">
            {allocationHoldings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 px-4 py-7 text-center dark:border-zinc-700">
                <PieChart className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
                <p className="text-sm font-medium">No investments logged yet</p>
                <p className="mt-1 text-xs text-zinc-500">
                  Log your current balances to see allocation.
                </p>
              </div>
            ) : (
              allocationHoldings.map((holding) => {
                const percentage = totalAllocation
                  ? (holding.amount / totalAllocation) * 100
                  : 0;
                return (
                  <div key={holding.category} className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-medium">
                        {holding.category}
                      </span>
                      <span className="shrink-0 text-right text-xs text-zinc-500 dark:text-zinc-400">
                        {percentage.toFixed(1)}% ·{" "}
                        <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                          {formatCurrency(holding.amount)}
                        </span>
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500"
                        style={{ width: `${Math.min(100, percentage)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      <AddTransactionModal
        isOpen={isInvestmentModalOpen}
        onClose={() => setIsInvestmentModalOpen(false)}
        onSuccess={() => void fetchData()}
        transaction={INVESTMENT_DRAFT}
      />
    </div>
  );
}
