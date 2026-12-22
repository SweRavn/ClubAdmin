// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Tries again after each delay (ms). For reads from the OS secure store:
 * Android's Keystore is a service of its own and can fail for a moment.
 */
export async function retrying<T>(
  read: () => Promise<T>,
  delays: readonly number[] = [100, 400],
): Promise<T> {
  for (const delay of delays) {
    try {
      return await read();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return read();
}
