// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the events module (P1.6, ADR 0038).
export type { EventFeeHandler, RegistrationFee } from "./event-fees.ts";
export { EventsModule } from "./events.module.ts";
export { EVENTS_MARK_SOURCE, EVENTS_PUBLIC_CONTENT, type PublicEventRow } from "./events.public.ts";
export { EVENT_PERSON_REFERENCES } from "./events.references.ts";
export type { EventRow, RegistrationRow } from "./events.repository.ts";
export { EventsService } from "./events.service.ts";
