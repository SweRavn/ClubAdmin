// SPDX-License-Identifier: AGPL-3.0-only
import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import {
  type ClubDetail,
  ClubDetailSchema,
  ClubParamsSchema,
  type SetClubPhoneNumbersInput,
  SetClubPhoneNumbersSchema,
  type UpdateClubSettingsInput,
  UpdateClubSettingsSchema,
} from "@laganda/shared";
import { Body, Controller } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { AdministratorsService } from "../administrators/index.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { ClubLooksService } from "../club-looks/index.ts";
import { PeopleService } from "../people/index.ts";
import { toClubResponse } from "./club-response.ts";
import { type Club, type ClubPhoneNumber, ClubsService } from "./clubs.service.ts";

@Controller("clubs")
export class ClubsController {
  private readonly clubs: ClubsService;
  private readonly administrators: AdministratorsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly looks: ClubLooksService;

  constructor(
    clubs: ClubsService,
    administrators: AdministratorsService,
    people: PeopleService,
    presenter: PersonPresenter,
    looks: ClubLooksService,
  ) {
    this.clubs = clubs;
    this.administrators = administrators;
    this.people = people;
    this.presenter = presenter;
    this.looks = looks;
  }

  @Endpoint({
    method: "GET",
    path: ":clubId",
    summary: "A club the caller is related to, with its managers",
    tags: ["clubs"],
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: ClubDetailSchema,
  })
  async getClub(@CurrentAuthorization() authz: RequestAuthorization): Promise<ClubDetail> {
    const { clubId } = resourceOf(authz, "club");
    return this.detail(authz, clubId);
  }

  @Endpoint({
    method: "PATCH",
    path: ":clubId/settings",
    summary:
      "Change the club's settings: time zone, contact details, organisation number, language (P1.6b)",
    tags: ["clubs"],
    access: { permission: "club.settings.update", resource: "club" },
    request: { params: ClubParamsSchema, body: UpdateClubSettingsSchema },
    response: ClubDetailSchema,
  })
  async updateSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateClubSettingsInput,
  ): Promise<ClubDetail> {
    const { clubId } = resourceOf(authz, "club");
    await this.clubs.updateSettings(tenantContext(authz, clubId), body);
    return this.detail(authz, clubId);
  }

  @Endpoint({
    method: "PUT",
    path: ":clubId/phone-numbers",
    summary: "Set the club's phone numbers (the whole list, in the order shown)",
    tags: ["clubs"],
    access: { permission: "club.settings.update", resource: "club" },
    request: { params: ClubParamsSchema, body: SetClubPhoneNumbersSchema },
    response: ClubDetailSchema,
  })
  async setPhoneNumbers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: SetClubPhoneNumbersInput,
  ): Promise<ClubDetail> {
    const { clubId } = resourceOf(authz, "club");
    await this.clubs.setPhoneNumbers(tenantContext(authz, clubId), body);
    return this.detail(authz, clubId);
  }

  private async detail(authz: RequestAuthorization, clubId: string): Promise<ClubDetail> {
    const context = tenantContext(authz, clubId);
    // One connection per call: the reads run one after the other.
    const club = await this.clubs.getClubWithLook(context);
    // The club's administrators: club.roles.manage through any role, each
    // once (issue #25); the managers page keeps the locked club_manager role.
    const managerIds = await this.administrators.holders(context);
    const phoneNumbers = await this.clubs.phoneNumbers(context);
    const managers = await this.presenter.present(
      authz,
      clubId,
      await this.people.summaries(context, managerIds),
    );
    return {
      ...toClubResponse(club),
      look: this.looks.present(club.look),
      managers,
      ...contactOf(club, phoneNumbers),
    };
  }
}

/** Contact details of the club (P1.6b): for people related to the club. */
function contactOf(club: Club, phoneNumbers: readonly ClubPhoneNumber[]) {
  return {
    email: club.email,
    organizationNumber: club.organizationNumber,
    address: club.address ?? null,
    phoneNumbers: phoneNumbers.map((p) => ({ id: p.id, label: p.label, number: p.number })),
    matchSettings: {
      matchPlayingTime: club.matchPlayingTime,
      matchNotes: club.matchNotes,
      matchScore: club.matchScore,
    },
    groupSettings: {
      ownersCanAppointCoOwners: club.ownersCanAppointCoOwners,
      groupOwnersAdmitToClub: club.groupOwnersAdmitToClub,
    },
    chatSettings: { writeToLeaders: club.writeToLeaders },
    attendanceSettings: { absenceNotices: club.absenceNotices },
    pictureSettings: { hideMinorPictures: club.hideMinorPictures },
    sizeCheck: sizeCheckOf(club),
  };
}

/** The club's months and child age for the sizes' question (P2.11), and the country's. */
function sizeCheckOf(club: {
  country: string;
  sizeCheckMonths: number[] | null;
  sizeCheckChildAge: number | null;
}) {
  const pack = isSupportedCountry(club.country) ? getCountryPack(club.country) : null;
  return {
    months: club.sizeCheckMonths,
    childAge: club.sizeCheckChildAge,
    countryMonths: [...(pack?.sizeCheck.months ?? [2, 8])],
    countryChildAge: pack?.ageRules.consentAge ?? 13,
  };
}
