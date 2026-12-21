import { Controller, Get, Header, Inject, NotFoundException, Param } from '@nestjs/common';
import { leaderboardSchema, type LeaderboardResponse } from '@stock-ex/shared';
import { LeaderboardService } from './leaderboard.service.js';

/**
 * GET /api/leaderboards/:board (docs/PERSISTENCE_PLAN.md P9): public, so it shows only display
 * names, avatars and win counts, never account ids. The global HTTP rate limit applies.
 */
@Controller('api/leaderboards')
export class LeaderboardController {
  constructor(@Inject(LeaderboardService) private readonly boards: LeaderboardService) {}

  @Get(':board')
  @Header('Cache-Control', 'public, max-age=30')
  async get(@Param('board') board: string): Promise<LeaderboardResponse> {
    const parsed = leaderboardSchema.safeParse(board);
    if (!parsed.success) throw new NotFoundException('There is no such leaderboard.');
    return this.boards.top(parsed.data);
  }
}
