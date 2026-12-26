// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the operators' messages to the clubs (P3.26 part C, ADR 0084).
export { PlatformMessagesModule } from "./platform-messages.module.ts";
export { PLATFORM_MESSAGE_PERSON_REFERENCES } from "./platform-messages.references.ts";
export { messagesFollowUp, unconfirmedInClub } from "./platform-messages.repository.ts";
export { PlatformMessagesService } from "./platform-messages.service.ts";
