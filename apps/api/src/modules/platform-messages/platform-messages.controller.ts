// SPDX-License-Identifier: AGPL-3.0-only
// The operators' messages to the clubs (P3.26 part C, ADR 0084 decision 7),
// for operators with `messages`, and the reader's page with its confirmation.
// No answer to an operator holds a person's name or address.

import {
  type MyPlatformMessage,
  MyPlatformMessageQuerySchema,
  MyPlatformMessageSchema,
  OkSchema,
  type OpsMessageClubList,
  OpsMessageClubListSchema,
  OpsMessageClubsQuerySchema,
  type PageQuery,
  PageQuerySchema,
  PLATFORM_MESSAGE_STATUSES,
  type PlatformMessage,
  type PlatformMessageClubsInput,
  PlatformMessageClubsSchema,
  type PlatformMessageInput,
  PlatformMessageInputSchema,
  type PlatformMessagePage,
  PlatformMessagePageSchema,
  PlatformMessageParamsSchema,
  PlatformMessageSchema,
  type SendPlatformMessageInput,
  SendPlatformMessageSchema,
  type UnconfirmedClubs,
  UnconfirmedClubsSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { PlatformMessagesService } from "./platform-messages.service.ts";

const TAGS = ["ops"];
const OK = { ok: true } as const;
const READ = { permission: "ops.messages.read", resource: "platform" } as const;
const SEND = { permission: "ops.messages.send", resource: "platform" } as const;

@Controller()
export class PlatformMessagesController {
  private readonly messages: PlatformMessagesService;

  constructor(messages: PlatformMessagesService) {
    this.messages = messages;
  }

  @Endpoint({
    method: "GET",
    path: "ops/platform-messages",
    summary: "Messages to the clubs, newest first, with how many have read and confirmed them",
    tags: TAGS,
    access: READ,
    request: { query: PageQuerySchema },
    response: PlatformMessagePageSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<PlatformMessagePage> {
    return this.messages.list(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/platform-messages",
    summary: "Write a message to the clubs; nothing is sent",
    tags: TAGS,
    access: SEND,
    request: { body: PlatformMessageInputSchema },
    response: z.object({ id: z.uuid() }),
    status: 201,
  })
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PlatformMessageInput,
  ): Promise<{ id: string }> {
    return { id: await this.messages.create(operatorActor(authz.context), body) };
  }

  @Endpoint({
    method: "GET",
    path: "ops/platform-message-clubs",
    summary: "Clubs by part of their name, to choose for a message (at most 20)",
    tags: TAGS,
    access: READ,
    request: { query: OpsMessageClubsQuerySchema },
    response: OpsMessageClubListSchema,
  })
  findClubs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: { q: string },
  ): Promise<OpsMessageClubList> {
    return this.messages.findClubs(operatorActor(authz.context), query.q);
  }

  @Endpoint({
    method: "GET",
    path: "ops/platform-messages/:messageId",
    summary: "A message with its texts, who would get it (counted) and how it has gone",
    tags: TAGS,
    access: READ,
    request: { params: PlatformMessageParamsSchema },
    response: PlatformMessageSchema,
  })
  message(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
  ): Promise<PlatformMessage> {
    return this.messages.message(operatorActor(authz.context), messageId);
  }

  @Endpoint({
    method: "PUT",
    path: "ops/platform-messages/:messageId",
    summary: "Change a message that is not sent; it is counted, and approved, again",
    tags: TAGS,
    access: SEND,
    request: { params: PlatformMessageParamsSchema, body: PlatformMessageInputSchema },
    response: OkSchema,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
    @Body() body: PlatformMessageInput,
  ): Promise<{ ok: true }> {
    await this.messages.update(operatorActor(authz.context), messageId, body);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "ops/platform-messages/:messageId",
    summary: "Delete a message that is not sent",
    tags: TAGS,
    access: SEND,
    request: { params: PlatformMessageParamsSchema },
    response: OkSchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
  ): Promise<{ ok: true }> {
    await this.messages.remove(operatorActor(authz.context), messageId);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "ops/platform-messages/:messageId/clubs",
    summary: "Send it to these clubs only",
    tags: TAGS,
    access: SEND,
    request: { params: PlatformMessageParamsSchema, body: PlatformMessageClubsSchema },
    response: OkSchema,
  })
  async setClubs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
    @Body() body: PlatformMessageClubsInput,
  ): Promise<{ ok: true }> {
    await this.messages.setClubs(operatorActor(authz.context), messageId, body.clubIds);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/platform-messages/:messageId/send",
    summary:
      "Send a message, confirming its version and how many get it; one to every member waits for a second operator",
    tags: TAGS,
    access: SEND,
    request: { params: PlatformMessageParamsSchema, body: SendPlatformMessageSchema },
    response: z.object({ status: z.enum(PLATFORM_MESSAGE_STATUSES) }),
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async send(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
    @Body() body: SendPlatformMessageInput,
  ): Promise<{ status: "sending" | "awaiting_approval" }> {
    return { status: await this.messages.send(operatorActor(authz.context), messageId, body) };
  }

  @Endpoint({
    method: "POST",
    path: "ops/platform-messages/:messageId/approve",
    summary: "Approve and send a message to every member that another operator asked to send",
    tags: TAGS,
    access: SEND,
    request: { params: PlatformMessageParamsSchema, body: SendPlatformMessageSchema },
    response: OkSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async approve(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
    @Body() body: SendPlatformMessageInput,
  ): Promise<{ ok: true }> {
    await this.messages.approve(operatorActor(authz.context), messageId, body);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "ops/platform-messages/:messageId/unconfirmed",
    summary: "The clubs where no manager has confirmed a security message: names and numbers only",
    tags: TAGS,
    access: READ,
    request: { params: PlatformMessageParamsSchema, query: PageQuerySchema },
    response: UnconfirmedClubsSchema,
  })
  unconfirmed(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
    @Query() query: PageQuery,
  ): Promise<UnconfirmedClubs> {
    return this.messages.unconfirmed(operatorActor(authz.context), messageId, query);
  }

  // --- The reader ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/platform-messages/:messageId",
    summary: "A message from whoever runs the installation, for those who got it",
    tags: ["me"],
    access: { authenticated: true },
    request: { params: PlatformMessageParamsSchema, query: MyPlatformMessageQuerySchema },
    response: MyPlatformMessageSchema,
  })
  mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
    @Query() query: { locale?: string },
  ): Promise<MyPlatformMessage> {
    return this.messages.mine(authz.context, messageId, query.locale);
  }

  @Endpoint({
    method: "POST",
    path: "me/platform-messages/:messageId/read",
    summary: "Mark a message as read; the sender sees only how many",
    tags: ["me"],
    access: { authenticated: true },
    request: { params: PlatformMessageParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
  ): Promise<{ ok: true }> {
    await this.messages.markRead(authz.context, messageId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "me/platform-messages/:messageId/confirm",
    summary: "Confirm a security message for the clubs one manages; the sender sees the clubs",
    tags: ["me"],
    access: { authenticated: true },
    request: { params: PlatformMessageParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async confirm(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("messageId") messageId: string,
  ): Promise<{ ok: true }> {
    await this.messages.confirm(authz.context, messageId);
    return OK;
  }
}
