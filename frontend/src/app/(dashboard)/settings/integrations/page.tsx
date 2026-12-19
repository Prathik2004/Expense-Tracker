"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Loader2,
  Plug,
  RefreshCw,
  Unplug,
} from "lucide-react";
import api from "@/lib/api";

type ConnectionStatus =
  | "CONNECTED"
  | "DISCONNECTED"
  | "CONNECTING"
  | "SYNCING"
  | "SYNC_FAILED"
  | "REAUTH_REQUIRED"
  | "ERROR";

interface IntegrationStatus {
  enabled: boolean;
  status: ConnectionStatus;
  connectedAt?: string;
  lastAuthenticatedAt?: string;
  lastSyncAt?: string;
  lastSyncStatus?: string;
  lastError?: string;
}

interface DiscoveredTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  CONNECTED: "Connected",
  DISCONNECTED: "Disconnected",
  CONNECTING: "Connecting",
  SYNCING: "Syncing",
  SYNC_FAILED: "Sync failed",
  REAUTH_REQUIRED: "Reconnect required",
  ERROR: "Connection error",
};

export default function IntegrationsSettingsPage() {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [tools, setTools] = useState<DiscoveredTool[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [operation, setOperation] = useState<
    "connect" | "complete" | "discover" | "sync" | "disconnect" | null
  >(null);
  // Set when INDmoney can only send the browser to a loopback address: the user
  // signs in on INDmoney, then pastes the address it lands on back here.
  const [pasteAuthorizationUrl, setPasteAuthorizationUrl] = useState("");
  const [pastedCallbackUrl, setPastedCallbackUrl] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadStatus = async () => {
    try {
      const response = await api.get<IntegrationStatus>(
        "/integrations/indmoney/status",
      );
      setStatus(response.data);
      setError("");
    } catch {
      setError("INDmoney connection status could not be loaded.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const callbackResult = new URLSearchParams(window.location.search).get(
      "indmoney",
    );
    if (callbackResult === "connected") {
      setMessage(
        "INDmoney connected. Discover its available tools to continue.",
      );
    } else if (callbackResult === "cancelled") {
      setMessage("INDmoney authorization was cancelled.");
    } else if (callbackResult === "error") {
      setError(
        "INDmoney authorization could not be completed. Please try again.",
      );
    }

    if (callbackResult) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    void loadStatus();
  }, []);

  const startConnect = async (forceReauthorization = false) => {
    setOperation("connect");
    setError("");
    setMessage("");
    try {
      const response = await api.post<{
        authorizationUrl: string | null;
        completion?: "redirect" | "paste";
      }>("/integrations/indmoney/connect", { forceReauthorization });
      if (!response.data.authorizationUrl) {
        await loadStatus();
        setMessage("INDmoney is already authorized.");
        return;
      }

      const authorizationUrl = new URL(response.data.authorizationUrl);
      if (authorizationUrl.origin !== "https://mcp.indmoney.com") {
        throw new Error("Unexpected INDmoney authorization host");
      }
      if (response.data.completion === "paste") {
        setPastedCallbackUrl("");
        setPasteAuthorizationUrl(authorizationUrl.href);
        return;
      }
      window.location.assign(authorizationUrl.href);
    } catch {
      setError(
        "Could not start INDmoney authorization. Check the backend integration configuration.",
      );
    } finally {
      setOperation(null);
    }
  };

  const completeConnect = async () => {
    setOperation("complete");
    setError("");
    setMessage("");
    try {
      const response = await api.post<{ result: "connected" | "cancelled" }>(
        "/integrations/indmoney/complete",
        { callbackUrl: pastedCallbackUrl },
      );
      setPasteAuthorizationUrl("");
      setPastedCallbackUrl("");
      await loadStatus();
      setMessage(
        response.data.result === "connected"
          ? "INDmoney connected. Discover its available tools to continue."
          : "INDmoney authorization was cancelled.",
      );
    } catch (err) {
      const response = (
        err as {
          response?: { status?: number; data?: { message?: unknown } };
        }
      )?.response;
      const detail = response?.data?.message;
      setError(
        response?.status === 400 && typeof detail === "string"
          ? detail
          : "Could not finish connecting. Copy the full address again, or start over with Connect INDmoney (each sign-in link works once, for 10 minutes).",
      );
    } finally {
      setOperation(null);
    }
  };

  const discoverTools = async () => {
    setOperation("discover");
    setError("");
    setMessage("");
    try {
      const response = await api.get<DiscoveredTool[]>(
        "/integrations/indmoney/tools",
      );
      setTools(response.data);
      setMessage(
        `Discovered ${response.data.length} INDmoney tools. None were executed.`,
      );
    } catch {
      setError(
        "Could not retrieve INDmoney's available tools. Reconnect if authorization has expired.",
      );
    } finally {
      setOperation(null);
    }
  };

  const syncHoldings = async () => {
    setOperation("sync");
    setError("");
    setMessage("");
    try {
      const response = await api.post<{
        syncedAt: string;
        assetTypesSynced: string[];
      }>("/integrations/indmoney/sync");
      await loadStatus();
      setMessage(
        `Fetched holdings for ${response.data.assetTypesSynced.length} asset types. No changes were made in INDmoney, and your manual portfolio entries were left unchanged.`,
      );
    } catch {
      setError(
        "INDmoney holdings could not be fetched. No changes were made in INDmoney; try again or reconnect.",
      );
    } finally {
      setOperation(null);
    }
  };

  const disconnect = async () => {
    if (
      !window.confirm(
        "Disconnect INDmoney and remove its saved authorization from Expensify?",
      )
    )
      return;
    setOperation("disconnect");
    setError("");
    setMessage("");
    try {
      const response = await api.post<{
        revocation: "revoked" | "unavailable" | "failed";
      }>("/integrations/indmoney/disconnect");
      setTools([]);
      await loadStatus();
      if (response.data.revocation === "failed") {
        setError(
          "Disconnected locally, but INDmoney did not confirm remote token revocation.",
        );
      } else if (response.data.revocation === "unavailable") {
        setMessage(
          "Disconnected locally. Remote token revocation was not available.",
        );
      } else {
        setMessage("INDmoney disconnected and its authorization was revoked.");
      }
    } catch {
      setError("INDmoney could not be disconnected.");
    } finally {
      setOperation(null);
    }
  };

  const isConnected =
    status?.status === "CONNECTED" ||
    status?.status === "SYNCING" ||
    status?.status === "SYNC_FAILED";
  const isBusy = operation !== null || status?.status === "SYNCING";

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-24 md:pb-8">
      <header>
        <h1 className="text-[28px] font-bold leading-tight tracking-tight">
          Integrations
        </h1>
        <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
          Manage secure connections to external financial services.
        </p>
      </header>

      {message && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          {message}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex items-start justify-between gap-4 p-5 sm:p-6">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Plug className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold">INDmoney</h2>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                Connect securely to view the tools INDmoney makes available to
                your account.
              </p>
            </div>
          </div>
          <div
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
              isConnected
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : status?.status === "REAUTH_REQUIRED" ||
                    status?.status === "ERROR"
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                  : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
            }`}
          >
            {status ? STATUS_LABELS[status.status] : "Checking"}
          </div>
        </div>

        <div className="grid gap-3 border-t border-zinc-100 px-5 py-4 text-sm dark:border-zinc-800 sm:grid-cols-2 sm:px-6">
          <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            )}
            <span>
              Integration {status?.enabled ? "enabled" : "not configured"}
            </span>
          </div>
          <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
            <Clock3 className="h-4 w-4 text-zinc-400" />
            <span>
              {status?.lastAuthenticatedAt
                ? `Last authorized ${new Date(status.lastAuthenticatedAt).toLocaleString()}`
                : "Not authorized yet"}
            </span>
          </div>
        </div>

        {status?.lastError && (
          <div className="mx-5 mb-4 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300 sm:mx-6">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{status.lastError}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2 border-t border-zinc-100 px-5 py-4 dark:border-zinc-800 sm:px-6">
          {!isConnected ? (
            <button
              type="button"
              disabled={!status?.enabled || isBusy}
              onClick={() =>
                void startConnect(status?.status === "REAUTH_REQUIRED")
              }
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {operation === "connect" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plug className="h-4 w-4" />
              )}
              {status?.status === "REAUTH_REQUIRED"
                ? "Reconnect INDmoney"
                : "Connect INDmoney"}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void discoverTools()}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
              >
                {operation === "discover" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Discover tools
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void startConnect(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 px-4 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Reauthorize
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void disconnect()}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-rose-200 px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-900/60 dark:text-rose-300 dark:hover:bg-rose-950/30"
              >
                {operation === "disconnect" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Unplug className="h-4 w-4" />
                )}
                Disconnect
              </button>
            </>
          )}
        </div>
      </section>

      {pasteAuthorizationUrl && (
        <section className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm dark:border-emerald-900/50 dark:bg-zinc-900/70 sm:p-6">
          <div>
            <h2 className="font-semibold">Finish connecting INDmoney</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              INDmoney only returns you to a local address, so this takes one
              extra step.
            </p>
          </div>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-zinc-700 dark:text-zinc-300">
            <li>Open INDmoney sign-in in a new tab and approve access.</li>
            <li>
              INDmoney then opens a page that will not load (it starts with
              http://127.0.0.1). That is expected.
            </li>
            <li>
              Copy the full address from that tab&apos;s address bar and paste
              it below.
            </li>
          </ol>
          <a
            href={pasteAuthorizationUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700"
          >
            <Plug className="h-4 w-4" />
            Open INDmoney sign-in
          </a>
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void completeConnect();
            }}
          >
            <label
              htmlFor="indmoney-callback-url"
              className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
            >
              Address INDmoney sent you to
            </label>
            <input
              id="indmoney-callback-url"
              type="url"
              required
              autoComplete="off"
              spellCheck={false}
              value={pastedCallbackUrl}
              onChange={(event) => setPastedCallbackUrl(event.target.value)}
              placeholder="http://127.0.0.1:53682/integrations/indmoney/callback?code=…"
              className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-zinc-700 dark:bg-zinc-950"
            />
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={!pastedCallbackUrl.trim() || operation !== null}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
              >
                {operation === "complete" && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                Finish connecting
              </button>
              <button
                type="button"
                onClick={() => {
                  setPasteAuthorizationUrl("");
                  setPastedCallbackUrl("");
                  void loadStatus();
                }}
                className="inline-flex h-10 items-center rounded-xl border border-zinc-200 px-4 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {!status?.enabled && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
          An administrator must enable the integration, configure its exact
          backend callback URL, and set the encryption key in the backend
          environment. No INDmoney credentials belong in the frontend.
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="px-5 py-4 sm:px-6">
          <h2 className="font-semibold">Portfolio import</h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Fetch-only sync stores an encrypted INDmoney snapshot separately. It
            never changes your INDmoney account or your manual portfolio
            entries.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 px-5 py-4 dark:border-zinc-800 sm:px-6">
          <button
            type="button"
            disabled={!isConnected || isBusy}
            onClick={() => void syncHoldings()}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
          >
            {operation === "sync" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Sync Now
          </button>
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            {status?.lastSyncAt
              ? `Last fetched ${new Date(status.lastSyncAt).toLocaleString()}`
              : "Not synced yet"}
          </div>
        </div>
      </section>

      {tools.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="px-5 py-4 sm:px-6">
            <h2 className="font-semibold">Discovered MCP tools</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Sync invokes only the approved read-only holdings fetch. Other
              discovered tools are never executed.
            </p>
          </div>
          <div className="divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
            {tools.map((tool) => (
              <details key={tool.name} className="group px-5 py-4 sm:px-6">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block break-all text-sm font-semibold">
                      {tool.name}
                    </span>
                    {tool.description && (
                      <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                        {tool.description}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {tool.annotations?.readOnlyHint === true
                      ? "Read-only hint"
                      : "Not reviewed"}
                  </span>
                </summary>
                <div className="mt-3 space-y-3">
                  <div>
                    <p className="mb-1 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                      Input schema
                    </p>
                    <pre className="max-h-80 overflow-auto rounded-xl bg-zinc-50 p-3 text-xs text-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
                      {JSON.stringify(tool.inputSchema ?? {}, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                      Output schema
                    </p>
                    <pre className="max-h-80 overflow-auto rounded-xl bg-zinc-50 p-3 text-xs text-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
                      {tool.outputSchema
                        ? JSON.stringify(tool.outputSchema, null, 2)
                        : "No output schema advertised by INDmoney."}
                    </pre>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
