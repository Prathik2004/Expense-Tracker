import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerModule } from '@nestjs/throttler';
import { User, UserSchema } from '../schemas/user.schema';
import { Lending, LendingSchema } from '../schemas/lending.schema';
import {
  TripExpenseLog,
  TripExpenseLogSchema,
} from '../schemas/trip-expense-log.schema';
import { TransactionsModule } from '../transactions/transactions.module';
import { BudgetsModule } from '../budgets/budgets.module';
import { GoalsModule } from '../goals/goals.module';
import { LiquidFundsModule } from '../liquid-funds/liquid-funds.module';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { IndmoneyModule } from '../integrations/indmoney/indmoney.module';
import {
  McpAccessToken,
  McpAccessTokenSchema,
} from './schemas/mcp-access-token.schema';
import { McpAuditLog, McpAuditLogSchema } from './schemas/mcp-audit-log.schema';
import { McpTokenService } from './mcp-token.service';
import { McpReadService } from './mcp-read.service';
import { McpServerService } from './mcp-server.service';
import { McpController } from './mcp.controller';
import { McpTokensController } from './mcp-tokens.controller';

@Module({
  imports: [
    ConfigModule,
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 10 }]),
    MongooseModule.forFeature([
      { name: McpAccessToken.name, schema: McpAccessTokenSchema },
      { name: McpAuditLog.name, schema: McpAuditLogSchema },
      { name: User.name, schema: UserSchema },
      { name: Lending.name, schema: LendingSchema },
      { name: TripExpenseLog.name, schema: TripExpenseLogSchema },
    ]),
    TransactionsModule,
    BudgetsModule,
    GoalsModule,
    LiquidFundsModule,
    PortfolioModule,
    NotificationsModule,
    IndmoneyModule,
  ],
  controllers: [McpController, McpTokensController],
  providers: [McpTokenService, McpReadService, McpServerService],
})
export class McpModule {}
