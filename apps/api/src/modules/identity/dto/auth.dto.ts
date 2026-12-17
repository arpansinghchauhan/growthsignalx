import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { UserDto } from './user.dto';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export class LoginDto {
  @ApiProperty({ example: 'editor@example.org' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(PASSWORD_MAX)
  password!: string;

  @ApiPropertyOptional({
    description: 'Six digits; required once TOTP is enabled',
    example: '123456',
  })
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'totpCode must be 6 digits' })
  totpCode?: string;
}

/** The refresh token is not here: it travels only in an httpOnly cookie. */
export class LoginResponseDto {
  @ApiProperty({ description: 'JWT; keep it in memory and send it as `Authorization: Bearer`' })
  accessToken!: string;

  @ApiProperty({ description: 'Seconds until the access token expires' })
  expiresIn!: number;

  @ApiProperty({ type: UserDto })
  user!: UserDto;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD_MAX)
  currentPassword!: string;

  @ApiProperty({ minLength: PASSWORD_MIN, maxLength: PASSWORD_MAX })
  @IsString()
  @MinLength(PASSWORD_MIN)
  @MaxLength(PASSWORD_MAX)
  newPassword!: string;
}

export class TotpSetupRequestDto {
  @ApiProperty({ description: 'Your current password; required to start enrolment' })
  @IsString()
  @MinLength(1)
  @MaxLength(PASSWORD_MAX)
  password!: string;
}

export class TotpSetupDto {
  @ApiProperty({ description: 'Open in an authenticator app; contains the secret, shown only now' })
  otpauthUri!: string;
}

export class TotpVerifyDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}
