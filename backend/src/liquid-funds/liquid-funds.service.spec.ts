import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { Goal } from '../schemas/goal.schema';
import { LiquidFundTransaction } from '../schemas/liquid-fund-transaction.schema';
import { GoalsService } from '../goals/goals.service';
import { LiquidFundsService } from './liquid-funds.service';

describe('LiquidFundsService goal deadline status', () => {
  let module: TestingModule;
  let service: LiquidFundsService;
  let goalModel: { findOne: jest.Mock };

  const userId = '507f1f77bcf86cd799439011';
  const goalId = '507f1f77bcf86cd799439012';

  beforeEach(async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
    goalModel = { findOne: jest.fn() };

    module = await Test.createTestingModule({
      providers: [
        LiquidFundsService,
        { provide: getModelToken(LiquidFundTransaction.name), useValue: {} },
        { provide: getModelToken(Goal.name), useValue: goalModel },
        { provide: GoalsService, useValue: {} },
      ],
    }).compile();

    service = module.get<LiquidFundsService>(LiquidFundsService);
    jest.spyOn(service, 'calculateGoalMetrics').mockResolvedValue({
      totalFunded: 0,
      withdrawn: 0,
      balanceAvailable: 0,
      stillRequired: 100,
      progress: 0,
    });
  });

  afterEach(async () => {
    jest.useRealTimers();
    await module.close();
  });

  const getStatusForDeadline = async (deadline: Date) => {
    goalModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: new Types.ObjectId(goalId),
        title: 'Savings goal',
        bucket: 'Savings goal',
        targetAmount: 100,
        deadline,
        completed: false,
      }),
    });

    const result = await service.getGoalAllocationDetails(userId, goalId);
    return result.status;
  };

  it('does not mark a goal overdue during its deadline day', async () => {
    await expect(getStatusForDeadline(new Date('2026-12-01T00:00:00.000Z')))
      .resolves.toBe('IN_PROGRESS');
  });

  it('marks a goal overdue after its deadline day has passed', async () => {
    await expect(getStatusForDeadline(new Date('2026-11-30T00:00:00.000Z')))
      .resolves.toBe('OVERDUE');
  });
});
