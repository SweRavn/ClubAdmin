// SPDX-License-Identifier: AGPL-3.0-only
// The product's name (ADR 0071): the only place it is written. Everything
// people see takes it from productName() in packages/i18n, which a
// self-hosted installation sets with the environment variable PRODUCT_NAME.
// No imports: the mobile app's configuration reads this file at build time.

export const PRODUCT_NAME = "Laganda";

/**
 * Names an installation may choose: letters, digits, spaces and . & -,
 * at most 40 characters. The characters that mean something in ICU
 * messages, email headers or iCalendar are not among them.
 */
export const PRODUCT_NAME_PATTERN = /^(?=.{1,40}$)[\p{L}\p{N}]+(?:[ .&-]+[\p{L}\p{N}]+)*$/u;
