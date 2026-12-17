import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Post,
  Req,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { rulesQuestionSchema, type Features, type RulesAnswer } from '@stock-ex/shared';
import { RateLimitService, LIMITS } from '../realtime/rate-limit.js';
import { AiClient } from './ai-client.js';
import { RulesService } from './rules.service.js';

/** GET /api/features and POST /api/rules/ask (spec 9.3, docs/AI_PLAN.md A11). */
@Controller('api')
export class AiController {
  constructor(
    @Inject(AiClient) private readonly ai: AiClient,
    @Inject(RulesService) private readonly rules: RulesService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  /** What the web app may offer. Reveals one flag, nothing about providers or keys. */
  @Get('features')
  @SkipThrottle()
  features(): Features {
    return { ai: this.ai.enabled };
  }

  /**
   * Answers a rules question from the rules text only, with citations. No sign-in: How to Play
   * is public, so the limit is per client IP (Express's `req.ip` honours TRUST_PROXY).
   */
  @Post('rules/ask')
  @HttpCode(HttpStatus.OK)
  async ask(@Body() body: unknown, @Req() req: { ip?: string }): Promise<RulesAnswer> {
    if (!this.ai.enabled) throw new NotFoundException('The rules assistant is not available.');
    const input = rulesQuestionSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException('Ask a question of 3 to 300 characters.');
    }
    if (!(await this.limits.allow(`rules:${req.ip ?? 'unknown'}`, LIMITS.rulesPerIp))) {
      throw new HttpException(
        'That is a lot of questions; try again in a minute.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return this.rules.ask(input.data.question);
  }
}
