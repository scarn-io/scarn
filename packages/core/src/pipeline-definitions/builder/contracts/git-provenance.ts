const GIT_COMMIT = /^[0-9a-f]{7,64}$/i;

export const GIT_BRANCH_MAX_LENGTH = 255;

/** The git commit a push was made from: 7 to 64 hex characters. */
export const isGitCommit = (value: string): boolean => GIT_COMMIT.test(value);
