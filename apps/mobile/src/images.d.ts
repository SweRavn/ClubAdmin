// SPDX-License-Identifier: AGPL-3.0-only
// Metro gives an imported picture as a number, for <Image source>.
declare module "*.png" {
  const picture: number;
  export default picture;
}
