import { describe, expect, it } from "vitest";
import { compareVersions, parseVersion } from "./release-notes";

describe("parseVersion", () => {
  it("reads major.minor.patch and nothing else", () => {
    expect(parseVersion("1.7.0")).toEqual({ major: 1, minor: 7, patch: 0 });
    for (const value of ["v1.7.0", "1.7", "1.7.0-beta", "01.7.0", ""]) expect(parseVersion(value), value).toBeNull();
  });
});

describe("compareVersions", () => {
  it("orders by major, then minor, then patch", () => {
    const sorted = ["1.10.0", "1.2.3", "2.0.0", "1.2.0"].map((v) => parseVersion(v)!).sort(compareVersions);
    expect(sorted).toEqual([parseVersion("1.2.0"), parseVersion("1.2.3"), parseVersion("1.10.0"), parseVersion("2.0.0")]);
  });
});
