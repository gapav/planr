/**
 * Semver helpers for `RELEASES` (decision 7). Coaches are no longer told about
 * releases; announcements are chosen by hand in `announcements.ts` (decision 18).
 */
export type Version = { major: number; minor: number; patch: number };

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** `major.minor.patch`, nothing else — no `v` prefix, pre-release or build tag. */
export function parseVersion(value: string): Version | null {
  const match = SEMVER.exec(value);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** Negative when `a` sorts before `b`. */
export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}
