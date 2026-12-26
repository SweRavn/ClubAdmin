// SPDX-License-Identifier: AGPL-3.0-only
// The clubs read endpoint lives in its own module: the club overview lists
// the administrators (administrators module, issue #25), and the modules it
// reads from depend on ClubsModule.
import { Module } from "@nestjs/common";

import { AdministratorsModule } from "../administrators/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubLooksModule } from "../club-looks/index.ts";
import { PeopleModule } from "../people/index.ts";
import { ClubsController } from "./clubs.controller.ts";
import { ClubsModule } from "./clubs.module.ts";

@Module({
  imports: [ClubsModule, ClubLooksModule, AdministratorsModule, PeopleModule, AuthorizationModule],
  controllers: [ClubsController],
})
export class ClubsApiModule {}
