export const secretStatusValues = [
  "active",
  "expiring_soon",
  "expired",
] as const;

export type SecretStatus = (typeof secretStatusValues)[number];

export const SECRET_NAME_MAX_LENGTH = 100;
