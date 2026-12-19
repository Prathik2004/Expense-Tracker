import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { IndmoneyConnectDto } from './dto/indmoney-connect.dto';
import { IndmoneyCompleteDto } from './dto/indmoney-complete.dto';
import { IndmoneyMcpClientService } from './indmoney-mcp-client.service';
import {
  buildIndmoneyFrontendRedirect,
  IndmoneyCallbackResult,
} from './indmoney-urls';

interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

@Controller('integrations/indmoney')
export class IndmoneyController {
  private readonly logger = new Logger(IndmoneyController.name);

  constructor(
    private readonly indmoneyService: IndmoneyMcpClientService,
    private readonly configService: ConfigService,
  ) {}

  @Get('status')
  @UseGuards(JwtAuthGuard)
  getStatus(@Req() req: AuthenticatedRequest) {
    return this.indmoneyService.getStatus(req.user.userId);
  }

  @Post('connect')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  async connect(
    @Req() req: AuthenticatedRequest,
    @Body() dto: IndmoneyConnectDto,
  ) {
    const result = await this.indmoneyService.beginAuthorization(
      req.user.userId,
      dto.forceReauthorization ?? false,
    );
    return {
      authorizationUrl: result.authorizationUrl || null,
      completion: result.completion,
    };
  }

  @Post('complete')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  async complete(
    @Req() req: AuthenticatedRequest,
    @Body() dto: IndmoneyCompleteDto,
  ) {
    const result = await this.indmoneyService.completeFromPastedCallback(
      req.user.userId,
      dto.callbackUrl,
    );
    return { result };
  }

  @Get('callback')
  @UseGuards(ThrottlerGuard)
  async callback(
    @Query('state') state: string | undefined,
    @Query('code') code: string | undefined,
    @Query('iss') issuer: string | undefined,
    @Query('error') authorizationError: string | undefined,
    @Res() res: Response,
  ) {
    let result: IndmoneyCallbackResult = 'error';
    try {
      if (state) {
        result = await this.indmoneyService.completeAuthorization(
          state,
          code,
          issuer,
          authorizationError,
        );
      }
    } catch {
      this.logger.warn(
        'INDmoney OAuth callback was rejected or could not be completed.',
      );
    }

    return res.redirect(
      buildIndmoneyFrontendRedirect(this.configService, result),
    );
  }

  @Get('tools')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  getTools(@Req() req: AuthenticatedRequest) {
    return this.indmoneyService.discoverTools(req.user.userId);
  }

  @Get('snapshot')
  @UseGuards(JwtAuthGuard)
  getSnapshot(@Req() req: AuthenticatedRequest) {
    return this.indmoneyService.getHoldingsSnapshot(req.user.userId);
  }

  @Post('sync')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  sync(@Req() req: AuthenticatedRequest) {
    return this.indmoneyService.syncHoldings(req.user.userId);
  }

  @Post('disconnect')
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  disconnect(@Req() req: AuthenticatedRequest) {
    return this.indmoneyService.disconnect(req.user.userId);
  }
}
