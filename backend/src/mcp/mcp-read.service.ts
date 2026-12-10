import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { TransactionsService } from '../transactions/transactions.service';
import { BudgetsService } from '../budgets/budgets.service';
import { GoalsService } from '../goals/goals.service';
import { LiquidFundsService } from '../liquid-funds/liquid-funds.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { NotificationsService } from '../notifications/notifications.service';
import { IndmoneyMcpClientService } from '../integrations/indmoney/indmoney-mcp-client.service';
import { User, UserDocument } from '../schemas/user.schema';
import { Lending, LendingDocument } from '../schemas/lending.schema';
import {
  TripExpenseLog,
  TripExpenseLogDocument,
} from '../schemas/trip-expense-log.schema';

/** Keys that are never returned to an MCP client. */
const STRIPPED_KEYS = new Set([
  '__v',
  'userId',
  'password',
  'googleId',
  'currentChallenge',
  'tokenHash',
  'legacyMigrationKey',
  'encryptedTokens',
  'encryptedHoldingsSnapshot',
]);

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Converts Mongoose documents to plain JSON and removes internal/sensitive keys. */
export function toPlain<T = unknown>(value: unknown): T {
  const json: unknown = JSON.parse(JSON.stringify(value ?? null));
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === 'object') {
      const output: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(
        node as Record<string, unknown>,
      )) {
        if (STRIPPED_KEYS.has(key)) continue;
        output[key === '_id' ? 'id' : key] = strip(child);
      }
      return output;
    }
    return node;
  };
  return strip(json) as T;
}

export interface TransactionFilters {
  page: number;
  limit: number;
  type: 'all' | 'income' | 'expense' | 'investment';
  categories?: string[];
  startDate?: string;
  endDate?: string;
  minAmount?: number;
  maxAmount?: number;
  search?: string;
  sort: 'date' | 'amount' | 'category' | 'createdAt';
  order: 'asc' | 'desc';
}

/** Shape returned by TransactionsService.getSummary (typed `any` upstream). */
interface MonthSummary {
  income: number;
  expense: number;
  investment: number;
  portfolioValue: number;
  balance: number;
  categoryBreakdown: { _id: string; total: number }[];
  transactions: unknown[];
}

/** Shape returned by BudgetsService.findAll (typed `any` upstream). */
interface BudgetWithSpent {
  monthlyLimit: number;
  spent: number;
  [key: string]: unknown;
}

export interface LiquidFundFilters {
  page: number;
  limit: number;
  fundName?: string;
  transactionType?: 'INVEST' | 'RETURN' | 'WITHDRAW';
  goalId?: string;
  startDate?: string;
  endDate?: string;
}

/**
 * Read-only facade used by the MCP server. It exposes only query methods and
 * is the single place the MCP layer touches application data; nothing here
 * creates, updates, or deletes records.
 */
@Injectable()
export class McpReadService {
  private readonly logger = new Logger(McpReadService.name);

  constructor(
    private readonly transactionsService: TransactionsService,
    private readonly budgetsService: BudgetsService,
    private readonly goalsService: GoalsService,
    private readonly liquidFundsService: LiquidFundsService,
    private readonly portfolioService: PortfolioService,
    private readonly notificationsService: NotificationsService,
    private readonly indmoneyService: IndmoneyMcpClientService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Lending.name)
    private readonly lendingModel: Model<LendingDocument>,
    @InjectModel(TripExpenseLog.name)
    private readonly tripModel: Model<TripExpenseLogDocument>,
  ) {}

  async getProfile(userId: string) {
    const user = await this.userModel
      .findById(userId)
      .select('name email createdAt')
      .lean()
      .exec();
    if (!user) throw new NotFoundException('Account not found');
    return toPlain(user);
  }

  async listTransactions(userId: string, filters: TransactionFilters) {
    const result = await this.transactionsService.findAll(userId, {
      page: filters.page,
      limit: filters.limit,
      type: filters.type,
      category: filters.categories?.length
        ? filters.categories.join(',')
        : undefined,
      startDate: filters.startDate ? startOfDay(filters.startDate) : undefined,
      endDate: filters.endDate ? endOfDay(filters.endDate) : undefined,
      minAmount: filters.minAmount,
      maxAmount: filters.maxAmount,
      search: filters.search ? escapeRegex(filters.search) : undefined,
      sort: filters.sort,
      order: filters.order,
    });
    return {
      transactions: toPlain(result.data),
      page: result.currentPage,
      totalPages: result.totalPages,
      totalItems: result.totalItems,
    };
  }

  async getTransaction(userId: string, id: string) {
    return toPlain(await this.transactionsService.findOne(userId, id));
  }

  async getMonthlySummary(
    userId: string,
    month: number,
    year: number,
    includeTransactions: boolean,
  ) {
    const summary = (await this.transactionsService.getSummary(
      userId,
      month,
      year,
    )) as MonthSummary;
    const { transactions, categoryBreakdown, ...totals } = summary;
    return toPlain({
      month,
      year,
      ...totals,
      transactionCount: transactions.length,
      expenseByCategory: categoryBreakdown.map((item) => ({
        category: item._id,
        total: item.total,
      })),
      ...(includeTransactions ? { transactions } : {}),
    });
  }

  async getAnnualSummary(userId: string, year: number) {
    const months = (await this.transactionsService.getAnnualSummary(
      userId,
      year,
    )) as MonthSummary[];
    const perMonth = months.map((summary, index) => ({
      month: index + 1,
      income: summary.income,
      expense: summary.expense,
      investment: summary.investment,
      balance: summary.balance,
      transactionCount: summary.transactions.length,
    }));
    const totals = perMonth.reduce(
      (acc, month) => ({
        income: acc.income + month.income,
        expense: acc.expense + month.expense,
        investment: acc.investment + month.investment,
        balance: acc.balance + month.balance,
      }),
      { income: 0, expense: 0, investment: 0, balance: 0 },
    );
    return { year, totals, months: perMonth };
  }

  async listBudgets(userId: string, month?: string) {
    const budgets = (await this.budgetsService.findAll(
      userId,
      month,
    )) as BudgetWithSpent[];
    return toPlain(
      budgets.map((budget) => ({
        ...budget,
        remaining: budget.monthlyLimit - budget.spent,
        percentUsed:
          budget.monthlyLimit > 0
            ? Math.round((budget.spent / budget.monthlyLimit) * 1000) / 10
            : null,
      })),
    );
  }

  async listGoals(userId: string) {
    return toPlain(await this.goalsService.findAll(userId));
  }

  async getGoal(userId: string, goalId: string) {
    const [goal, contributions, fundTransactions] = await Promise.all([
      this.goalsService.findOne(userId, goalId),
      this.goalsService.getContributions(userId, goalId),
      this.liquidFundsService.getTransactionsForGoal(userId, goalId),
    ]);
    return toPlain({ ...goal, contributions, fundTransactions });
  }

  async getGoalsSummary(userId: string) {
    return toPlain(await this.goalsService.getGoalsSummary(userId));
  }

  async listLiquidFundTransactions(userId: string, filters: LiquidFundFilters) {
    const result = await this.liquidFundsService.findAll(userId, {
      page: filters.page,
      limit: filters.limit,
      fundName: filters.fundName ? escapeRegex(filters.fundName) : undefined,
      transactionType: filters.transactionType,
      goalId: filters.goalId,
      startDate: filters.startDate ? startOfDay(filters.startDate) : undefined,
      endDate: filters.endDate ? endOfDay(filters.endDate) : undefined,
      sort: 'date',
      order: 'desc',
    });
    return {
      transactions: toPlain(result.data),
      page: result.currentPage,
      totalPages: result.totalPages,
      totalItems: result.totalItems,
    };
  }

  async getLiquidFundSummary(userId: string) {
    return toPlain(await this.liquidFundsService.getLiquidFundSummary(userId));
  }

  async listLending(
    userId: string,
    filters: { page: number; limit: number; personName?: string },
  ) {
    const filter: Record<string, unknown> = {
      userId: new Types.ObjectId(userId),
    };
    if (filters.personName) {
      filter.personName = {
        $regex: escapeRegex(filters.personName),
        $options: 'i',
      };
    }
    const [records, totalItems] = await Promise.all([
      this.lendingModel
        .find(filter)
        .sort({ date: -1 })
        .skip((filters.page - 1) * filters.limit)
        .limit(filters.limit)
        .select('-transactionId')
        .lean()
        .exec(),
      this.lendingModel.countDocuments(filter).exec(),
    ]);
    return {
      records: toPlain(records),
      page: filters.page,
      totalPages: Math.ceil(totalItems / filters.limit),
      totalItems,
    };
  }

  async getLendingSummary(userId: string) {
    const byPerson = await this.lendingModel.aggregate<{
      _id: string;
      total: number;
      count: number;
      lastLentOn: Date;
    }>([
      { $match: { userId: new Types.ObjectId(userId) } },
      {
        $group: {
          _id: '$personName',
          total: { $sum: '$amount' },
          count: { $sum: 1 },
          lastLentOn: { $max: '$date' },
        },
      },
      { $sort: { total: -1 } },
    ]);
    return {
      totalLent: byPerson.reduce((sum, person) => sum + person.total, 0),
      people: byPerson.map((person) => ({
        personName: person._id,
        total: person.total,
        records: person.count,
        lastLentOn: person.lastLentOn,
      })),
    };
  }

  async getPortfolio(userId: string) {
    const manual: unknown = await this.portfolioService.getPortfolio(userId);
    let indmoney: unknown = null;
    let indmoneyNote: string | undefined;
    try {
      indmoney = await this.indmoneyService.getHoldingsSnapshot(userId);
    } catch (error) {
      this.logger.warn(
        `INDmoney snapshot unavailable for MCP: ${String(error)}`,
      );
      indmoneyNote = 'The saved INDmoney snapshot could not be read.';
    }
    return toPlain({
      manual,
      indmoneySnapshot: indmoney,
      ...(indmoneyNote ? { indmoneyNote } : {}),
    });
  }

  async listTrips(userId: string) {
    const trips = await this.tripModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    return toPlain(
      trips.map((trip) => {
        const byAccount: Record<string, number> = {};
        let total = 0;
        for (const expense of trip.expenses ?? []) {
          total += expense.amount;
          byAccount[expense.account] =
            (byAccount[expense.account] ?? 0) + expense.amount;
        }
        return { ...trip, total, totalByAccount: byAccount };
      }),
    );
  }

  async listNotifications(userId: string, page: number, limit: number) {
    return toPlain(await this.notificationsService.list(userId, page, limit));
  }
}

function startOfDay(date: string): string {
  return `${date}T00:00:00.000`;
}

function endOfDay(date: string): string {
  return `${date}T23:59:59.999`;
}
