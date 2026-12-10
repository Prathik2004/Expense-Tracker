import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MCP_SCOPES, McpScope } from './mcp-scopes';
import { McpReadService } from './mcp-read.service';
import { McpTokenService, VerifiedMcpToken } from './mcp-token.service';

const MAX_RESULT_CHARS = 120_000;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const objectId = z
  .string()
  .regex(/^[a-fA-F0-9]{24}$/, 'Must be a 24-character hexadecimal id');
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the YYYY-MM-DD format');
const page = z
  .number()
  .int()
  .min(1)
  .max(10_000)
  .default(1)
  .describe('Page number, starting at 1');
const year = z.number().int().min(2000).max(2100);

export interface McpToolContext {
  token: VerifiedMcpToken;
  read: McpReadService;
  tokens: McpTokenService;
  ip?: string;
}

interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  /** Scope required to see and call the tool; `null` means always available. */
  scope: McpScope | null;
  inputSchema: z.ZodObject;
  run: (args: unknown, ctx: McpToolContext) => Promise<unknown>;
}

/** Binds a tool handler to its schema so its arguments are fully typed. */
function defineTool<S extends z.ZodObject>(
  definition: Omit<ToolDefinition, 'inputSchema' | 'run'> & {
    inputSchema: S;
    run: (args: z.output<S>, ctx: McpToolContext) => Promise<unknown>;
  },
): ToolDefinition {
  return {
    ...definition,
    run: (args, ctx) => definition.run(args as z.output<S>, ctx),
  };
}

const TOOLS: ToolDefinition[] = [
  defineTool({
    name: 'get_access_info',
    title: 'Access info',
    description:
      'Describe this connection: the token name, which read-only permissions it has, when it expires, and which tools are available. Call this first if unsure what data you can read.',
    scope: null,
    inputSchema: z.object({}),
    run: (_args, ctx) =>
      Promise.resolve({
        tokenName: ctx.token.name,
        expiresAt: ctx.token.expiresAt,
        access: 'read-only',
        grantedPermissions: ctx.token.scopes.map((scope) => ({
          scope,
          ...MCP_SCOPES[scope],
        })),
        notGranted: (Object.keys(MCP_SCOPES) as McpScope[]).filter(
          (scope) => !ctx.token.scopes.includes(scope),
        ),
        availableTools: TOOLS.filter(
          (tool) =>
            tool.scope === null || ctx.token.scopes.includes(tool.scope),
        ).map((tool) => tool.name),
      }),
  }),
  defineTool({
    name: 'get_profile',
    title: 'Get profile',
    description:
      "Get the account holder's name, email, and when the account was created.",
    scope: 'profile:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.getProfile(ctx.token.userId),
  }),
  defineTool({
    name: 'list_transactions',
    title: 'List transactions',
    description:
      'List income, expense, and investment transactions with optional filters, sorted and paginated. Amounts are in Indian rupees (INR).',
    scope: 'transactions:read',
    inputSchema: z.object({
      page,
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(25)
        .describe('Results per page (max 100)'),
      type: z.enum(['all', 'income', 'expense', 'investment']).default('all'),
      categories: z
        .array(z.string().min(1).max(60))
        .max(20)
        .optional()
        .describe('Only these categories'),
      startDate: isoDate
        .optional()
        .describe('Inclusive start date, YYYY-MM-DD'),
      endDate: isoDate.optional().describe('Inclusive end date, YYYY-MM-DD'),
      minAmount: z.number().min(0).optional(),
      maxAmount: z.number().min(0).optional(),
      search: z
        .string()
        .min(1)
        .max(100)
        .optional()
        .describe('Case-insensitive text to find in descriptions'),
      sort: z.enum(['date', 'amount', 'category', 'createdAt']).default('date'),
      order: z.enum(['asc', 'desc']).default('desc'),
    }),
    run: (args, ctx) => ctx.read.listTransactions(ctx.token.userId, args),
  }),
  defineTool({
    name: 'get_transaction',
    title: 'Get transaction',
    description: 'Get one transaction by its id.',
    scope: 'transactions:read',
    inputSchema: z.object({ id: objectId }),
    run: (args, ctx) => ctx.read.getTransaction(ctx.token.userId, args.id),
  }),
  defineTool({
    name: 'get_monthly_summary',
    title: 'Monthly summary',
    description:
      'Totals for one month: income, expense, investment, balance, and expense by category. Set includeTransactions to also return every transaction in that month.',
    scope: 'transactions:read',
    inputSchema: z.object({
      month: z
        .number()
        .int()
        .min(1)
        .max(12)
        .describe('1 = January … 12 = December'),
      year,
      includeTransactions: z.boolean().default(false),
    }),
    run: (args, ctx) =>
      ctx.read.getMonthlySummary(
        ctx.token.userId,
        args.month,
        args.year,
        args.includeTransactions,
      ),
  }),
  defineTool({
    name: 'get_annual_summary',
    title: 'Annual summary',
    description:
      'Month-by-month income, expense, investment, and balance for a year, plus yearly totals.',
    scope: 'transactions:read',
    inputSchema: z.object({ year }),
    run: (args, ctx) => ctx.read.getAnnualSummary(ctx.token.userId, args.year),
  }),
  defineTool({
    name: 'list_budgets',
    title: 'List budgets',
    description:
      'List monthly category budgets with the amount spent, remaining, and percent used. Omit month to list every month.',
    scope: 'budgets:read',
    inputSchema: z.object({
      month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM')
        .optional(),
    }),
    run: (args, ctx) => ctx.read.listBudgets(ctx.token.userId, args.month),
  }),
  defineTool({
    name: 'list_goals',
    title: 'List goals',
    description:
      'List savings goals with target, amount funded, amount still required, progress, and status.',
    scope: 'goals:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.listGoals(ctx.token.userId),
  }),
  defineTool({
    name: 'get_goal',
    title: 'Get goal',
    description:
      'Get one goal with its contributions and the liquid fund transactions linked to it.',
    scope: 'goals:read',
    inputSchema: z.object({ id: objectId }),
    run: (args, ctx) => ctx.read.getGoal(ctx.token.userId, args.id),
  }),
  defineTool({
    name: 'get_goals_summary',
    title: 'Goals summary',
    description:
      'Totals across all goals: targets, funded, withdrawn, still required, completed and in-progress counts.',
    scope: 'goals:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.getGoalsSummary(ctx.token.userId),
  }),
  defineTool({
    name: 'list_liquid_fund_transactions',
    title: 'List liquid fund transactions',
    description:
      'List liquid fund investments, returns, and withdrawals with optional filters, newest first.',
    scope: 'liquid_funds:read',
    inputSchema: z.object({
      page,
      limit: z.number().int().min(1).max(100).default(25),
      fundName: z.string().min(1).max(100).optional(),
      transactionType: z.enum(['INVEST', 'RETURN', 'WITHDRAW']).optional(),
      goalId: objectId.optional(),
      startDate: isoDate.optional(),
      endDate: isoDate.optional(),
    }),
    run: (args, ctx) =>
      ctx.read.listLiquidFundTransactions(ctx.token.userId, args),
  }),
  defineTool({
    name: 'get_liquid_fund_summary',
    title: 'Liquid fund summary',
    description:
      'Total invested, returned, withdrawn, and net value of liquid funds, broken down by fund.',
    scope: 'liquid_funds:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.getLiquidFundSummary(ctx.token.userId),
  }),
  defineTool({
    name: 'list_lending_records',
    title: 'List lending records',
    description:
      'List money lent to people, newest first, optionally filtered by person name.',
    scope: 'lending:read',
    inputSchema: z.object({
      page,
      limit: z.number().int().min(1).max(100).default(25),
      personName: z.string().min(1).max(100).optional(),
    }),
    run: (args, ctx) => ctx.read.listLending(ctx.token.userId, args),
  }),
  defineTool({
    name: 'get_lending_summary',
    title: 'Lending summary',
    description:
      'Total amount lent overall and per person, with the number of records and the most recent date.',
    scope: 'lending:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.getLendingSummary(ctx.token.userId),
  }),
  defineTool({
    name: 'get_portfolio',
    title: 'Get portfolio',
    description:
      'Portfolio overview: manually recorded holdings and invested totals, the saved valuation, and the latest synced INDmoney holdings snapshot if one exists.',
    scope: 'portfolio:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.getPortfolio(ctx.token.userId),
  }),
  defineTool({
    name: 'list_trips',
    title: 'List trips',
    description:
      'List trip workspaces with every expense, the trip total, and totals per paying account.',
    scope: 'trips:read',
    inputSchema: z.object({}),
    run: (_args, ctx) => ctx.read.listTrips(ctx.token.userId),
  }),
  defineTool({
    name: 'list_notifications',
    title: 'List notifications',
    description: 'List notifications Expensify has sent, newest first.',
    scope: 'notifications:read',
    inputSchema: z.object({
      page,
      limit: z.number().int().min(1).max(50).default(20),
    }),
    run: (args, ctx) =>
      ctx.read.listNotifications(ctx.token.userId, args.page, args.limit),
  }),
];

export const MCP_TOOL_NAMES = TOOLS.map((tool) => tool.name);

/** Tool names visible to a token with the given scopes. */
export function toolsForScopes(scopes: readonly McpScope[]): string[] {
  return TOOLS.filter(
    (tool) => tool.scope === null || scopes.includes(tool.scope),
  ).map((tool) => tool.name);
}

/**
 * Registers only the tools the token's scopes allow. Tools outside the
 * granted scopes are never registered, so the client cannot list or call them.
 * Each handler re-checks the scope as a second line of defence.
 */
export function registerReadOnlyTools(
  server: McpServer,
  ctx: McpToolContext,
  logger: Logger,
): void {
  const granted = new Set<McpScope>(ctx.token.scopes);

  for (const tool of TOOLS) {
    if (tool.scope !== null && !granted.has(tool.scope)) continue;

    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { title: tool.title, ...READ_ONLY_ANNOTATIONS },
      },
      async (args: Record<string, unknown>): Promise<CallToolResult> => {
        const startedAt = Date.now();
        const audit = (
          outcome: 'success' | 'error' | 'denied',
          errorMessage?: string,
        ) =>
          void ctx.tokens.audit({
            token: ctx.token,
            tool: tool.name,
            outcome,
            durationMs: Date.now() - startedAt,
            args,
            errorMessage,
            ip: ctx.ip,
          });

        if (tool.scope !== null && !granted.has(tool.scope)) {
          audit('denied', `Missing scope ${tool.scope}`);
          return errorResult(
            `This token does not have the "${tool.scope}" permission.`,
          );
        }

        try {
          const data = await tool.run(args, ctx);
          const text = JSON.stringify(data ?? null);
          if (text.length > MAX_RESULT_CHARS) {
            audit('error', 'Result too large');
            return errorResult(
              'The result is too large to return. Narrow the date range or filters, or use a smaller page size.',
            );
          }
          audit('success');
          return { content: [{ type: 'text', text }] };
        } catch (error) {
          if (
            error instanceof NotFoundException ||
            error instanceof BadRequestException ||
            error instanceof ForbiddenException
          ) {
            audit('error', error.message);
            return errorResult(error.message);
          }
          logger.error(
            `MCP tool ${tool.name} failed`,
            error instanceof Error ? error.stack : String(error),
          );
          audit('error', 'Internal error');
          return errorResult(
            'Expensify could not read this data right now. Please try again.',
          );
        }
      },
    );
  }
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}
