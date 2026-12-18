import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, type Db } from '@stock-ex/db';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';

/** The game server's Postgres pool, as the app role (data only, no DDL). */
@Injectable()
export class ServerDb implements OnApplicationShutdown {
  private readonly client: ReturnType<typeof createDb>;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    // Lazy: postgres.js opens connections on the first query, so a server without games to
    // save never holds one.
    this.client = createDb(env.DATABASE_URL, { max: 4 });
  }

  get db(): Db {
    return this.client.db;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.sql.end({ timeout: 2 }).catch(() => undefined);
  }
}
