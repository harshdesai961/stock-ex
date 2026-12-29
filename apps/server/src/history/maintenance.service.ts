import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  accountsDueDeletion,
  accountsDueNotice,
  deleteAccount,
  deleteExpiredRows,
  deleteGamesWithoutAccounts,
  markNoticeSent,
} from '@stock-ex/db';
import { createMailer, inactiveAccountEmail, type SendEmail } from '@stock-ex/mail';
import { INACTIVE_ACCOUNT_YEARS, INACTIVITY_NOTICE_DAYS } from '@stock-ex/shared';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';
import { LeaderboardService } from './leaderboard.service.js';
import { ServerDb } from './server-db.js';

const DAY_MS = 86_400_000;
/** Most accounts handled per run, so a backlog never floods the email provider. */
export const BATCH = 100;

/** When notices and deletions are due, for a run at `now` (spec 12.3, PERSISTENCE_PLAN P13). */
export function inactivityCutoffs(now: number) {
  const threeYearsAgo = new Date(now);
  threeYearsAgo.setUTCFullYear(threeYearsAgo.getUTCFullYear() - INACTIVE_ACCOUNT_YEARS);
  return {
    /** Inactive since before this: send the notice. */
    noticeBefore: new Date(threeYearsAgo.getTime() + INACTIVITY_NOTICE_DAYS * DAY_MS),
    /** Noticed before this and not back since: delete. */
    deleteNoticedBefore: new Date(now - INACTIVITY_NOTICE_DAYS * DAY_MS),
    /** The date the notice promises. */
    deleteOn: new Date(now + INACTIVITY_NOTICE_DAYS * DAY_MS),
  };
}

/**
 * The daily clean-up job (docs/PERSISTENCE_PLAN.md P13): deletes accounts whose notice ran out,
 * sends notices to accounts nearly 3 years inactive, deletes games no account can open (P2) and
 * expired sessions, emailed links and rate-limit counters (they hold IP addresses), and rebuilds the leaderboards from Postgres. Logs counts only, never addresses.
 */
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);
  private readonly send: SendEmail;
  private readonly loginUrl: string;

  constructor(
    @Inject(SERVER_ENV) env: ServerEnv,
    @Inject(ServerDb) private readonly database: ServerDb,
    @Inject(LeaderboardService) private readonly boards: LeaderboardService,
  ) {
    this.send = createMailer(env);
    this.loginUrl = new URL('/login', env.WEB_URL).toString();
  }

  async run(
    now = Date.now(),
  ): Promise<{ deleted: number; noticed: number; games: number; expired: number }> {
    const { db } = this.database;
    const cutoffs = inactivityCutoffs(now);

    let deleted = 0;
    let games = 0;
    for (const userId of await accountsDueDeletion(db, cutoffs.deleteNoticedBefore, BATCH)) {
      games += (await deleteAccount(db, userId)).deletedGames;
      deleted++;
    }

    let noticed = 0;
    for (const account of await accountsDueNotice(db, cutoffs.noticeBefore, BATCH)) {
      try {
        // Sent before it's marked: a failed send is retried tomorrow rather than skipped.
        await this.send(
          inactiveAccountEmail(account.email, account.name, this.loginUrl, cutoffs.deleteOn),
        );
        if (await markNoticeSent(db, account.userId, cutoffs.noticeBefore)) noticed++;
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        this.logger.warn({ code: typeof code === 'string' ? code : 'unknown' }, 'notice not sent');
      }
    }

    games += await deleteGamesWithoutAccounts(db);
    const expired = await deleteExpiredRows(db, new Date(now));
    await this.boards.rebuild('all', now);
    await this.boards.rebuild('week', now);
    this.logger.log({ deleted, noticed, games, expired }, 'account maintenance done');
    return { deleted, noticed, games, expired };
  }
}
