import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { ENV_VAR_NAME_PATTERN } from "@scarn/shared-core/environment";
import type { UserSecretOwner } from "../domain/secret-owner";
import {
  normalizeSecretName,
  SecretEntityBase,
  type SecretEntityBaseProps,
  type SecretRowProps,
} from "./secret-entity-base";

export type UserSecretEntityProps = SecretEntityBaseProps<UserSecretOwner>;

export type CreateUserSecretEntityProps = Omit<
  UserSecretEntityProps,
  "id" | "lastUsedAt" | "createdAt" | "updatedAt"
> & {
  id?: UuidV7 | undefined;
  now: Date;
};

/**
 * Trims a user secret name and checks it has the same shape as a project
 * secret name (uppercase letters, digits and underscores, not starting with
 * a digit), so the two read alike wherever a key field names one. Throws
 * `SECRET_NAME_INVALID`.
 */
export const normalizeUserSecretName = (name: string): string => {
  const trimmed = normalizeSecretName(name);
  if (!ENV_VAR_NAME_PATTERN.test(trimmed)) {
    throw new CoreValidationError(
      "Secret name must be uppercase letters, digits and underscores, not starting with a digit",
      "SECRET_NAME_INVALID",
    );
  }
  return trimmed;
};

/**
 * A generic named value a user saves for themselves, beside their fixed
 * integration credentials. Only a user may own one, it never expires and it
 * carries no metadata. A user's connections point at it by id.
 */
export class UserSecretEntity extends SecretEntityBase<UserSecretOwner> {
  public readonly kind = "user_secret" as const;
  public readonly expiresAt = null;

  private constructor(props: UserSecretEntityProps) {
    super(props, "user_secret");
  }

  static create(props: CreateUserSecretEntityProps): UserSecretEntity {
    const { now, id, ...rest } = props;
    return new UserSecretEntity({
      ...rest,
      name: normalizeUserSecretName(rest.name),
      id: id ?? createUuidV7(),
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  static rehydrate(props: UserSecretEntityProps): UserSecretEntity {
    return new UserSecretEntity(props);
  }

  protected override normalizeName(name: string): string {
    return normalizeUserSecretName(name);
  }

  protected withBaseProps(props: SecretEntityBaseProps<UserSecretOwner>): this {
    return new UserSecretEntity(props) as this;
  }

  toJSON(): SecretRowProps {
    return {
      ...this.baseJSON(),
      kind: this.kind,
      valueKind: "static",
      metadataJson: {},
      expiresAt: null,
    };
  }
}
