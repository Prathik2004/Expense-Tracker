/**
 * Read-only permission scopes that a user can grant to an MCP access token.
 *
 * Every scope is strictly read-only. There is intentionally no write scope:
 * the MCP server never registers a tool that creates, updates, or deletes data.
 */
export const MCP_SCOPES = {
  'profile:read': {
    label: 'Profile',
    description: 'Your name, email, and account creation date.',
  },
  'transactions:read': {
    label: 'Transactions',
    description:
      'Income, expense, and investment transactions plus monthly and annual summaries.',
  },
  'budgets:read': {
    label: 'Budgets',
    description: 'Monthly category budgets and how much of each is spent.',
  },
  'goals:read': {
    label: 'Goals',
    description: 'Savings goals, their funding progress, and contributions.',
  },
  'liquid_funds:read': {
    label: 'Liquid funds',
    description: 'Liquid fund investments, returns, and withdrawals.',
  },
  'lending:read': {
    label: 'Lending',
    description: 'Money you have lent to people and the totals per person.',
  },
  'portfolio:read': {
    label: 'Portfolio',
    description:
      'Portfolio value, invested amounts, allocation, and synced INDmoney holdings.',
  },
  'trips:read': {
    label: 'Trips',
    description: 'Trip workspaces and their shared expenses.',
  },
  'notifications:read': {
    label: 'Notification history',
    description: 'Notifications Expensify has sent you.',
  },
} as const;

export type McpScope = keyof typeof MCP_SCOPES;

export const ALL_MCP_SCOPES = Object.keys(MCP_SCOPES) as McpScope[];

export function isMcpScope(value: unknown): value is McpScope {
  return typeof value === 'string' && value in MCP_SCOPES;
}

/** Expiry choices offered to users, in days. `null` is not allowed: every token expires. */
export const MCP_TOKEN_EXPIRY_DAYS = [7, 30, 90, 180, 365] as const;
export const MCP_DEFAULT_EXPIRY_DAYS = 90;
export const MCP_MAX_ACTIVE_TOKENS_PER_USER = 10;
