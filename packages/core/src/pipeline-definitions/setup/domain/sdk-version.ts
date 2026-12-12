/**
 * Comparing `@scarn/sdk` versions for **Upgrade available**
 * (setups-and-library decision 21): `major.minor.patch`, with an optional
 * `-prerelease` that sorts before its release. Build metadata is ignored.
 */
type ParsedVersion = {
  core: [number, number, number];
  prerelease: string[];
};

const VERSION_PATTERN =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

const parseVersion = (version: string): ParsedVersion | null => {
  const match = VERSION_PATTERN.exec(version.trim());
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : [],
  };
};

const compareIdentifiers = (left: string, right: string): number => {
  const leftNumeric = /^\d+$/.test(left);
  const rightNumeric = /^\d+$/.test(right);
  if (leftNumeric && rightNumeric) return Number(left) - Number(right);
  if (leftNumeric) return -1;
  if (rightNumeric) return 1;
  return left < right ? -1 : left > right ? 1 : 0;
};

const comparePrerelease = (left: string[], right: string[]): number => {
  if (left.length === 0 || right.length === 0) {
    return right.length - left.length;
  }
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const l = left[index];
    const r = right[index];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const compared = compareIdentifiers(l, r);
    if (compared !== 0) return compared;
  }
  return 0;
};

/**
 * Whether `candidate` is a newer version than `current`. Either one not
 * being a version means no: an unreadable version never offers an upgrade.
 */
export const isNewerSdkVersion = (candidate: string, current: string): boolean => {
  const next = parseVersion(candidate);
  const now = parseVersion(current);
  if (!next || !now) return false;
  for (let index = 0; index < 3; index++) {
    const difference = (next.core[index] ?? 0) - (now.core[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return comparePrerelease(next.prerelease, now.prerelease) > 0;
};
