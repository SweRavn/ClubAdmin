// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { PasswordCheckController } from "./password-check.controller.ts";
import { PasswordCheckService } from "./password-check.service.ts";

@Module({ controllers: [PasswordCheckController], providers: [PasswordCheckService] })
export class PasswordCheckModule {}
