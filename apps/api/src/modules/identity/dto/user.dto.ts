import { ApiProperty } from '@nestjs/swagger';
import { ROLES, Role } from '../../../core/auth/auth-user';
import type { User } from '../../../core/database/generated/client';

/** A user as the API shows it. Fields are listed one by one: a new column is never exposed by default. */
export class UserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: ROLES })
  role!: Role;

  @ApiProperty()
  totpEnabled!: boolean;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ description: 'The owner must choose a new password before anything else' })
  mustChangePassword!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastLoginAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    totpEnabled: user.totpEnabled,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}
