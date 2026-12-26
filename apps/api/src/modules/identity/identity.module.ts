// SPDX-License-Identifier: AGPL-3.0-only
import { DEV_AUTH_MOBILE_CLIENT } from "@laganda/shared";
import {
  type DynamicModule,
  Inject,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from "@nestjs/common";
import { APP_GUARD, Reflector } from "@nestjs/core";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { RateLimiter } from "../../platform/http/rate-limiter.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { VALKEY_CLIENT, type ValkeyClient } from "../../platform/infra/valkey.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { AntiAbuseModule, AntiAbuseService } from "../anti-abuse/index.ts";
import {
  AuthorizationModule,
  AuthorizationService,
  PersonPresenter,
} from "../authorization/index.ts";
import { ClubLooksModule } from "../club-looks/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { GroupsModule } from "../groups/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { NotificationsModule, NotificationsService } from "../notifications/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { RolesModule, RolesService } from "../roles/index.ts";
import { TestServerModule } from "../test-server/index.ts";
import { AuthGuard } from "./auth.guard.ts";
import { DevController } from "./dev.controller.ts";
import { DevPersonasService } from "./dev-personas.service.ts";
import { IdentityService } from "./identity.service.ts";
import { MeController } from "./me.controller.ts";
import { RequestLimits } from "./request-limits.ts";
import { databaseName } from "./revoked-sessions.ts";
import { SessionsService, zitadelSessions } from "./sessions.service.ts";
import { TokenVerifier } from "./token-verifier.ts";

@Module({})
export class IdentityModule implements OnModuleInit, OnApplicationShutdown {
  private readonly sessions: SessionsService;

  constructor(@Inject(SessionsService) sessions: SessionsService) {
    this.sessions = sessions;
  }

  onModuleInit(): Promise<void> {
    return this.sessions.start();
  }

  onApplicationShutdown(): Promise<void> {
    return this.sessions.stop();
  }

  /** The dev controller (persona list) exists only when DEV_AUTH is on. */
  static register(config: Pick<ApiConfig, "DEV_AUTH">): DynamicModule {
    return {
      module: IdentityModule,
      // Global: SessionsService is also used by modules that end someone
      // else's sessions (a suspended administrator, P1.15 A3).
      global: true,
      imports: [
        AccountsModule,
        AntiAbuseModule,
        AuthorizationModule,
        PeopleModule,
        ClubsModule,
        ClubLooksModule,
        GroupsModule,
        MembershipsModule,
        NotificationsModule,
        RolesModule,
        TestServerModule,
      ],
      controllers: config.DEV_AUTH ? [MeController, DevController] : [MeController],
      providers: [
        {
          provide: TokenVerifier,
          inject: [API_CONFIG],
          useFactory: (c: ApiConfig) =>
            new TokenVerifier({
              issuer: c.AUTH_ISSUER,
              audience: c.AUTH_AUDIENCE,
              jwksUrl: c.AUTH_JWKS_URL,
              devAuthKey: c.DEV_AUTH ? c.DEV_AUTH_KEY : undefined,
            }),
        },
        {
          provide: RequestLimits,
          inject: [API_CONFIG, VALKEY_CLIENT],
          useFactory: (c: ApiConfig, valkey: ValkeyClient) =>
            new RequestLimits(new RateLimiter(valkey, c.RATE_LIMIT_NAMESPACE), c),
        },
        {
          provide: IdentityService,
          inject: [AccountsService, RequestLimits, SessionsService],
          useFactory: (
            accounts: AccountsService,
            limits: RequestLimits,
            sessions: SessionsService,
          ) => new IdentityService(accounts, limits, sessions),
        },
        {
          provide: SessionsService,
          inject: [API_CONFIG, DATABASE, VALKEY_CLIENT, NotificationsService],
          useFactory: (
            c: ApiConfig,
            db: OptionalDatabase,
            valkey: ValkeyClient,
            notifications: NotificationsService,
          ) => {
            const zitadelUrl = c.ZITADEL_API_URL ?? c.AUTH_ISSUER;
            return new SessionsService(
              requireDatabase(db),
              valkey,
              zitadelUrl && c.ZITADEL_API_TOKEN
                ? zitadelSessions(zitadelUrl, c.ZITADEL_API_TOKEN)
                : undefined,
              notifications,
              databaseName(c.DATABASE_URL),
            );
          },
        },
        {
          provide: DevPersonasService,
          inject: [
            AccountsService,
            PeopleService,
            ClubsService,
            MembershipsService,
            RolesService,
            PersonPresenter,
          ],
          useFactory: (
            accounts: AccountsService,
            people: PeopleService,
            clubs: ClubsService,
            memberships: MembershipsService,
            roles: RolesService,
            presenter: PersonPresenter,
          ) => new DevPersonasService({ accounts, people, clubs, memberships, roles, presenter }),
        },
        {
          provide: APP_GUARD,
          inject: [
            API_CONFIG,
            Reflector,
            TokenVerifier,
            IdentityService,
            AuthorizationService,
            RequestLimits,
            SessionsService,
            EntitlementsService,
            AntiAbuseService,
          ],
          useFactory: (
            c: ApiConfig,
            reflector: Reflector,
            verifier: TokenVerifier,
            identity: IdentityService,
            authorization: AuthorizationService,
            limits: RequestLimits,
            sessions: SessionsService,
            entitlements: EntitlementsService,
            antiAbuse: AntiAbuseService,
          ) =>
            new AuthGuard(
              reflector,
              verifier,
              identity,
              authorization,
              limits,
              sessions,
              new Set(
                [c.AUTH_MOBILE_CLIENT_ID, c.DEV_AUTH ? DEV_AUTH_MOBILE_CLIENT : undefined].filter(
                  (id): id is string => Boolean(id),
                ),
              ),
              entitlements,
              antiAbuse,
            ),
        },
      ],
      exports: [IdentityService, TokenVerifier, SessionsService],
    };
  }
}
