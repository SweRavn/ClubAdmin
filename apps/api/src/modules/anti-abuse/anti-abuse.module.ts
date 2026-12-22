// SPDX-License-Identifier: AGPL-3.0-only
import { Inject, Module, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { RateLimiter } from "../../platform/http/rate-limiter.ts";
import { DATABASE, type OptionalDatabase } from "../../platform/infra/database.ts";
import { VALKEY_CLIENT, type ValkeyClient } from "../../platform/infra/valkey.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { AntiAbuseController } from "./anti-abuse.controller.ts";
import { AntiAbuseService } from "./anti-abuse.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [AntiAbuseController],
  providers: [
    {
      provide: AntiAbuseService,
      inject: [DATABASE, API_CONFIG, VALKEY_CLIENT],
      useFactory: (db: OptionalDatabase, config: ApiConfig, valkey: ValkeyClient) =>
        new AntiAbuseService(db, {
          config,
          valkey,
          limiter: new RateLimiter(valkey, config.RATE_LIMIT_NAMESPACE),
        }),
    },
  ],
  exports: [AntiAbuseService],
})
export class AntiAbuseModule implements OnModuleInit, OnApplicationShutdown {
  private readonly antiAbuse: AntiAbuseService;

  constructor(@Inject(AntiAbuseService) antiAbuse: AntiAbuseService) {
    this.antiAbuse = antiAbuse;
  }

  onModuleInit(): Promise<void> {
    return this.antiAbuse.start();
  }

  onApplicationShutdown(): void {
    this.antiAbuse.stop();
  }
}
