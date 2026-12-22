// SPDX-License-Identifier: AGPL-3.0-only
import { retrying } from "./retry.ts";

describe("retrying", () => {
  it("reads once when it works", async () => {
    const read = jest.fn(() => Promise.resolve("value"));
    await expect(retrying(read, [0, 0])).resolves.toBe("value");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failure", async () => {
    const read = jest.fn(() => Promise.resolve("value"));
    read.mockRejectedValueOnce(new Error("keystore busy"));
    await expect(retrying(read, [0, 0])).resolves.toBe("value");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("fails with the last error when it keeps failing", async () => {
    const read = jest.fn(() => Promise.reject(new Error("keystore gone")));
    await expect(retrying(read, [0, 0])).rejects.toThrow("keystore gone");
    expect(read).toHaveBeenCalledTimes(3);
  });
});
