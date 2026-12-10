"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import api from "@/lib/api";

type Scope = string;

interface ScopeInfo {
  scope: Scope;
  label: string;
  description: string;
  tools: string[];
}

interface McpConfig {
  serverUrl: string;
  scopes: ScopeInfo[];
  expiryDays: number[];
  defaultExpiryDays: number;
  maxActiveTokens: number;
}

interface McpToken {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: Scope[];
  status: "active" | "expired" | "revoked";
  createdAt?: string;
  expiresAt: string;
  revokedAt?: string;
  lastUsedAt?: string;
  usageCount: number;
}

interface ActivityEntry {
  _id: string;
  tool: string;
  outcome: "success" | "error" | "denied";
  durationMs?: number;
  arguments?: string;
  errorMessage?: string;
  createdAt: string;
}

const STATUS_STYLES: Record<McpToken["status"], string> = {
  active: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
  expired: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  revoked: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
};

const formatDate = (value?: string) => (value ? new Date(value).toLocaleString() : "Never");

function getErrorMessage(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
  if (Array.isArray(message)) return message.join(" ");
  return message || fallback;
}

function ScopeSwitch({
  info,
  checked,
  disabled,
  onChange,
}: {
  info: ScopeInfo;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = `scope-${info.scope}`;
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {info.label}
        </label>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{info.description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-zinc-900 ${
          checked ? "bg-emerald-600" : "bg-zinc-300 dark:bg-zinc-700"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 transition hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
    >
      {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <div className="flex items-start gap-2">
      <pre className="min-w-0 flex-1 overflow-x-auto rounded-xl bg-zinc-950 p-3 text-xs leading-relaxed text-zinc-100">
        {code}
      </pre>
      <CopyButton value={code} label={label} />
    </div>
  );
}

export default function McpSettingsPage() {
  const [config, setConfig] = useState<McpConfig | null>(null);
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState("Claude");
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [selectedScopes, setSelectedScopes] = useState<Scope[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newToken, setNewToken] = useState<{ token: string; name: string } | null>(null);

  const [busyTokenId, setBusyTokenId] = useState<string | null>(null);
  const [activity, setActivity] = useState<Record<string, ActivityEntry[] | "loading">>({});

  const load = useCallback(async () => {
    try {
      const [configResponse, tokensResponse] = await Promise.all([
        api.get<McpConfig>("/mcp-tokens/config"),
        api.get<McpToken[]>("/mcp-tokens"),
      ]);
      setConfig(configResponse.data);
      setTokens(tokensResponse.data);
      setExpiresInDays(configResponse.data.defaultExpiryDays);
      setError("");
    } catch (err) {
      setError(getErrorMessage(err, "MCP settings could not be loaded. Refresh to try again."));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleNewScope = (scope: Scope, next: boolean) =>
    setSelectedScopes((current) => (next ? [...current, scope] : current.filter((item) => item !== scope)));

  const createToken = async () => {
    setIsSubmitting(true);
    setError("");
    setMessage("");
    try {
      const response = await api.post<{ token: string; record: McpToken }>("/mcp-tokens", {
        name: name.trim(),
        scopes: selectedScopes,
        expiresInDays,
      });
      setNewToken({ token: response.data.token, name: response.data.record.name });
      setTokens((current) => [response.data.record, ...current]);
      setIsCreating(false);
      setSelectedScopes([]);
      setName("Claude");
    } catch (err) {
      setError(getErrorMessage(err, "The token could not be created. Please try again."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const updateScopes = async (token: McpToken, scope: Scope, next: boolean) => {
    const scopes = next ? [...token.scopes, scope] : token.scopes.filter((item) => item !== scope);
    if (scopes.length === 0) {
      setError("A token needs at least one permission. Revoke it instead to remove all access.");
      return;
    }
    setBusyTokenId(token.id);
    setError("");
    setMessage("");
    try {
      const response = await api.patch<McpToken>(`/mcp-tokens/${token.id}`, { scopes });
      setTokens((current) => current.map((item) => (item.id === token.id ? response.data : item)));
      setMessage(`Permissions for "${token.name}" updated. Claude sees the change on its next request.`);
    } catch (err) {
      setError(getErrorMessage(err, "Permissions could not be updated."));
    } finally {
      setBusyTokenId(null);
    }
  };

  const revokeToken = async (token: McpToken) => {
    if (!window.confirm(`Revoke "${token.name}"? Any Claude connection using it stops working immediately. This cannot be undone.`)) return;
    setBusyTokenId(token.id);
    setError("");
    setMessage("");
    try {
      const response = await api.delete<McpToken>(`/mcp-tokens/${token.id}`);
      setTokens((current) => current.map((item) => (item.id === token.id ? response.data : item)));
      setMessage(`"${token.name}" was revoked.`);
    } catch (err) {
      setError(getErrorMessage(err, "The token could not be revoked."));
    } finally {
      setBusyTokenId(null);
    }
  };

  const loadActivity = async (tokenId: string) => {
    if (activity[tokenId]) return;
    setActivity((current) => ({ ...current, [tokenId]: "loading" }));
    try {
      const response = await api.get<ActivityEntry[]>(`/mcp-tokens/${tokenId}/activity`, { params: { limit: 25 } });
      setActivity((current) => ({ ...current, [tokenId]: response.data }));
    } catch {
      setActivity((current) => ({ ...current, [tokenId]: [] }));
    }
  };

  const serverUrl = config?.serverUrl ?? "";
  const activeCount = tokens.filter((token) => token.status === "active").length;
  const canCreate = Boolean(config) && activeCount < (config?.maxActiveTokens ?? 0);

  if (isLoading) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-24 md:pb-8">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">MCP</h1>
          <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
            Let Claude read your Expensify data through MCP. Access is read-only and limited to the permissions you turn on.
          </p>
        </div>
        {!isCreating && !newToken && (
          <button
            type="button"
            disabled={!canCreate}
            onClick={() => {
              setIsCreating(true);
              setMessage("");
            }}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            <Plus className="h-4 w-4" />
            Create token
          </button>
        )}
      </header>

      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          {error}
        </div>
      )}

      <section className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Bot className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">MCP server URL</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Use this URL with an access token. Claude can only look things up; it cannot add, edit, or delete anything.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-zinc-100 px-3 py-2 text-xs dark:bg-zinc-800">{serverUrl}</code>
              <CopyButton value={serverUrl} label="Copy server URL" />
            </div>
          </div>
        </div>
      </section>

      {newToken && (
        <section className="space-y-4 rounded-2xl border border-emerald-300 bg-emerald-50/60 p-5 dark:border-emerald-800 dark:bg-emerald-950/20 sm:p-6">
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p className="text-sm">
              <span className="font-semibold">Copy your token for “{newToken.name}” now.</span> For your security it is shown only once and can&apos;t be viewed again.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2 font-mono text-xs dark:bg-zinc-900">{newToken.token}</code>
            <CopyButton value={newToken.token} label="Copy access token" />
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Claude Code</h3>
            <CodeBlock
              label="Copy Claude Code command"
              code={`claude mcp add --transport http expensify ${serverUrl} --header "Authorization: Bearer ${newToken.token}"`}
            />
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Claude Desktop (claude_desktop_config.json)</h3>
            <CodeBlock
              label="Copy Claude Desktop configuration"
              code={JSON.stringify(
                {
                  mcpServers: {
                    expensify: {
                      command: "npx",
                      args: ["-y", "mcp-remote", serverUrl, "--header", "Authorization:${AUTH_HEADER}"],
                      env: { AUTH_HEADER: `Bearer ${newToken.token}` },
                    },
                  },
                },
                null,
                2,
              )}
            />
          </div>
          <button
            type="button"
            onClick={() => setNewToken(null)}
            className="inline-flex h-10 items-center rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700"
          >
            I&apos;ve saved my token
          </button>
        </section>
      )}

      {isCreating && config && (
        <section className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="space-y-4 p-5 sm:p-6">
            <h2 className="font-semibold">New access token</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="token-name" className="text-sm font-medium">Name</label>
                <input
                  id="token-name"
                  value={name}
                  maxLength={60}
                  onChange={(event) => setName(event.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm outline-none focus:border-emerald-400 dark:border-zinc-700 dark:bg-zinc-950"
                />
                <p className="mt-1 text-xs text-zinc-500">For example, “Claude Desktop on laptop”.</p>
              </div>
              <div>
                <label htmlFor="token-expiry" className="text-sm font-medium">Expires after</label>
                <select
                  id="token-expiry"
                  value={expiresInDays}
                  onChange={(event) => setExpiresInDays(Number(event.target.value))}
                  className="mt-1.5 h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm outline-none focus:border-emerald-400 dark:border-zinc-700 dark:bg-zinc-950"
                >
                  {config.expiryDays.map((days) => (
                    <option key={days} value={days}>{days} days</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Permissions (read-only)</h3>
                <button
                  type="button"
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-300"
                  onClick={() =>
                    setSelectedScopes(selectedScopes.length === config.scopes.length ? [] : config.scopes.map((info) => info.scope))
                  }
                >
                  {selectedScopes.length === config.scopes.length ? "Turn all off" : "Turn all on"}
                </button>
              </div>
              <div className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
                {config.scopes.map((info) => (
                  <ScopeSwitch
                    key={info.scope}
                    info={info}
                    checked={selectedScopes.includes(info.scope)}
                    onChange={(next) => toggleNewScope(info.scope, next)}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-5 py-4 dark:border-zinc-800 sm:px-6">
            <button
              type="button"
              disabled={isSubmitting || !name.trim() || selectedScopes.length === 0}
              onClick={() => void createToken()}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Create token
            </button>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="inline-flex h-10 items-center rounded-xl border border-zinc-200 px-4 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            {selectedScopes.length === 0 && (
              <span className="text-xs text-zinc-500">Turn on at least one permission.</span>
            )}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Access tokens
          <span className="text-xs font-normal text-zinc-500">
            {activeCount} of {config?.maxActiveTokens ?? 0} active
          </span>
        </h2>

        {tokens.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center dark:border-zinc-700">
            <KeyRound className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
            <p className="text-sm font-medium">No access tokens yet</p>
            <p className="mt-1 text-xs text-zinc-500">Create a token to connect Claude to your data.</p>
          </div>
        ) : (
          tokens.map((token) => {
            const isActive = token.status === "active";
            const entries = activity[token.id];
            return (
              <article key={token.id} className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
                <div className="flex flex-wrap items-start justify-between gap-3 p-5">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{token.name}</h3>
                    <p className="mt-0.5 font-mono text-xs text-zinc-500">{token.tokenPrefix}…</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold capitalize ${STATUS_STYLES[token.status]}`}>
                    {token.status}
                  </span>
                </div>
                <dl className="grid gap-2 border-t border-zinc-100 px-5 py-3 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-300 sm:grid-cols-4">
                  <div><dt className="text-zinc-400">Created</dt><dd>{formatDate(token.createdAt)}</dd></div>
                  <div><dt className="text-zinc-400">{token.status === "revoked" ? "Revoked" : "Expires"}</dt><dd>{formatDate(token.status === "revoked" ? token.revokedAt : token.expiresAt)}</dd></div>
                  <div><dt className="text-zinc-400">Last used</dt><dd>{formatDate(token.lastUsedAt)}</dd></div>
                  <div><dt className="text-zinc-400">Requests</dt><dd>{token.usageCount}</dd></div>
                </dl>

                {config && (
                  <details className="group border-t border-zinc-100 dark:border-zinc-800">
                    <summary className="cursor-pointer list-none px-5 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                      Permissions · {token.scopes.length} on
                    </summary>
                    <div className="divide-y divide-zinc-100 px-5 pb-2 dark:divide-zinc-800">
                      {config.scopes.map((info) => (
                        <ScopeSwitch
                          key={info.scope}
                          info={info}
                          checked={token.scopes.includes(info.scope)}
                          disabled={!isActive || busyTokenId === token.id}
                          onChange={(next) => void updateScopes(token, info.scope, next)}
                        />
                      ))}
                    </div>
                  </details>
                )}

                <details
                  className="border-t border-zinc-100 dark:border-zinc-800"
                  onToggle={(event) => {
                    if ((event.currentTarget as HTMLDetailsElement).open) void loadActivity(token.id);
                  }}
                >
                  <summary className="cursor-pointer list-none px-5 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                    Recent activity
                  </summary>
                  <div className="px-5 pb-4">
                    {entries === "loading" || entries === undefined ? (
                      <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                    ) : entries.length === 0 ? (
                      <p className="text-xs text-zinc-500">Claude hasn&apos;t read any data with this token yet.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs">
                        {entries.map((entry) => (
                          <li key={entry._id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span className="text-zinc-400">{new Date(entry.createdAt).toLocaleString()}</span>
                            <span className="font-mono">{entry.tool}</span>
                            <span className={entry.outcome === "success" ? "text-emerald-600" : "text-rose-600"}>
                              {entry.outcome}
                              {entry.errorMessage ? ` · ${entry.errorMessage}` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </details>

                {isActive && (
                  <div className="border-t border-zinc-100 px-5 py-3 dark:border-zinc-800">
                    <button
                      type="button"
                      disabled={busyTokenId === token.id}
                      onClick={() => void revokeToken(token)}
                      className="inline-flex h-9 items-center gap-2 rounded-xl border border-rose-200 px-3 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/60 dark:text-rose-300 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="h-4 w-4" />
                      Revoke token
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
