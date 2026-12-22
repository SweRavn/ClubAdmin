// SPDX-License-Identifier: AGPL-3.0-only
// Address ranges in memory (S.1 part B).
import { BlockList, isIP } from "node:net";

const familyOf = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");

/** An address or range as entered, with its prefix length; null if it is not one, or covers everything. */
export function parseNetwork(value: string): string | null {
  const [address = "", length, rest] = value.split("/");
  const version = isIP(address);
  if (version === 0 || rest !== undefined) return null;
  const max = version === 4 ? 32 : 128;
  const prefix = length === undefined ? max : Number(length);
  // Wider ranges would challenge whole countries.
  if (!Number.isInteger(prefix) || prefix > max || prefix < (version === 4 ? 8 : 16)) return null;
  return `${address}/${prefix}`;
}

export function networkMatcher(networks: readonly string[]): (ip: string) => boolean {
  const list = new BlockList();
  for (const network of networks) {
    const [address = "", prefix] = network.split("/");
    list.addSubnet(address, Number(prefix), familyOf(address));
  }
  return (ip) => isIP(ip) !== 0 && list.check(ip, familyOf(ip));
}

/** Whom an address counts as: an IPv6 customer has at least a /64. */
export function addressKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  // An IPv4 address in IPv6 form (::ffff:192.0.2.1) is that IPv4 address.
  const mapped = right.at(-1);
  if (mapped?.includes(".")) return mapped;
  const zeros = ip.includes("::") ? Array<string>(8 - left.length - right.length).fill("0") : [];
  return `${[...left, ...zeros, ...right]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
