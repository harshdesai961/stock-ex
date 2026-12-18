import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AiClient } from './ai/ai-client.js';
import { AiController } from './ai/ai.controller.js';
import { RulesService } from './ai/rules.service.js';
import { SERVER_ENV, type ServerEnv } from './config/env.js';
import { HealthController } from './health/health.controller.js';
import { GameGateway } from './game/game.gateway.js';
import { GameQueue } from './game/game-queue.js';
import { GameStore } from './game/game-store.js';
import { GAME_TIMING, timingFor, type GameTiming } from './game/timing.js';
import { HealthService } from './health/health.service.js';
import { HistoryService } from './history/history.service.js';
import { LeaderboardController } from './history/leaderboard.controller.js';
import { LeaderboardService } from './history/leaderboard.service.js';
import { MaintenanceService } from './history/maintenance.service.js';
import { ServerDb } from './history/server-db.js';
import { InFlight } from './realtime/in-flight.js';
import { RateLimitService } from './realtime/rate-limit.js';
import { SocketAuthService } from './realtime/socket-auth.service.js';
import { SocketGateway } from './realtime/socket.gateway.js';
import { ChatGateway } from './rooms/chat.gateway.js';
import { ChatStore } from './rooms/chat-store.js';
import { RoomGateway } from './rooms/room.gateway.js';
import { RoomStore } from './rooms/room-store.js';
import { KeyedQueue } from './store/keyed-queue.js';

/** Test hooks, passed through DI rather than environment variables. */
export interface AppOptions {
  timing?: Partial<GameTiming>;
}

@Module({})
export class AppModule {
  /** The environment is validated before Nest starts and handed in here, so DI never sees raw process.env. */
  static forRoot(env: ServerEnv, options: AppOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // HTTP rate limit per IP (spec 12.2). Socket limits are added with the gateway in M2.
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
      ],
      controllers: [HealthController, AiController, LeaderboardController],
      providers: [
        { provide: SERVER_ENV, useValue: env },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        HealthService,
        // Real-time: token check, rate limits and the Socket.IO gateway (spec 6, 12.2).
        SocketAuthService,
        RateLimitService,
        InFlight,
        SocketGateway,
        // Room lobby: live rooms in Redis, one change at a time per room (spec 6).
        KeyedQueue,
        RoomStore,
        RoomGateway,
        // Table chat: recent history per room and a report queue (spec 6).
        ChatStore,
        ChatGateway,
        // Games: snapshots in Redis, BullMQ timers and bots, per-viewer views.
        { provide: GAME_TIMING, useValue: { ...timingFor(env), ...options.timing } },
        GameStore,
        GameQueue,
        GameGateway,
        // Saved games, leaderboards and the daily account clean-up (docs/PERSISTENCE_PLAN.md).
        ServerDb,
        LeaderboardService,
        HistoryService,
        MaintenanceService,
        // AI (FEATURE_AI, M6): the `ai` queue to the worker and the rules assistant.
        AiClient,
        RulesService,
      ],
    };
  }
}
