import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { AllowPasswordChange, Public } from '../../../core/auth/public.decorator';
import type { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import {
  ChangePasswordDto,
  LoginDto,
  LoginResponseDto,
  TotpSetupDto,
  TotpSetupRequestDto,
  TotpVerifyDto,
} from '../dto/auth.dto';
import { UserDto } from '../dto/user.dto';
import { AuthService, ClientInfo, Tokens } from '../services/auth.service';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie';

const clientOf = (request: Request): ClientInfo => ({
  ip: request.ip ?? null,
  userAgent: request.headers['user-agent'] ?? null,
});

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Email and password (and TOTP code) → access token; sets the refresh cookie',
  })
  @ApiEnvelope(LoginResponseDto)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponseDto> {
    return this.respond(response, await this.auth.login(dto, clientOf(request)));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiCookieAuth('gsx_refresh')
  @ApiOperation({ summary: 'Rotate the refresh cookie and return a new access token' })
  @ApiEnvelope(LoginResponseDto)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponseDto> {
    try {
      return this.respond(response, await this.auth.refresh(readRefreshCookie(request)));
    } catch (error) {
      clearRefreshCookie(response, this.config.auth.secureCookies);
      throw error;
    }
  }

  @AllowPasswordChange()
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke the current session' })
  async logout(
    @CurrentUser() caller: AuthUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<null> {
    await this.auth.logout(caller);
    clearRefreshCookie(response, this.config.auth.secureCookies);
    return null;
  }

  @AllowPasswordChange()
  @Get('me')
  @ApiOperation({ summary: 'The signed-in user' })
  @ApiEnvelope(UserDto)
  me(@CurrentUser() caller: AuthUser): Promise<UserDto> {
    return this.auth.me(caller);
  }

  @AllowPasswordChange()
  @Post('password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change your own password; other sessions end' })
  async changePassword(
    @CurrentUser() caller: AuthUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<null> {
    await this.auth.changePassword(caller, dto.currentPassword, dto.newPassword);
    return null;
  }

  @Post('totp/setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start TOTP enrolment: returns the otpauth URI' })
  @ApiEnvelope(TotpSetupDto)
  totpSetup(
    @CurrentUser() caller: AuthUser,
    @Body() dto: TotpSetupRequestDto,
  ): Promise<TotpSetupDto> {
    return this.auth.totpSetup(caller, dto.password);
  }

  @Post('totp/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Finish TOTP enrolment with a code from the app' })
  @ApiEnvelope(UserDto)
  totpVerify(@CurrentUser() caller: AuthUser, @Body() dto: TotpVerifyDto): Promise<UserDto> {
    return this.auth.totpVerify(caller, dto.code);
  }

  private respond(response: Response, tokens: Tokens): LoginResponseDto {
    setRefreshCookie(
      response,
      tokens.refreshToken,
      tokens.refreshExpiresAt,
      this.config.auth.secureCookies,
    );
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn, user: tokens.user };
  }
}
