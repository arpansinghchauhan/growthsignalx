import { Global, Module } from '@nestjs/common';
import { TOKEN_VERIFIER } from '../../core/auth/auth-user';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { AuthController } from './controllers/auth.controller';
import { UsersController } from './controllers/users.controller';
import { SessionRepository } from './repositories/session.repository';
import { UserRepository } from './repositories/user.repository';
import { AuthService } from './services/auth.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';
import { UsersService } from './services/users.service';

/** Global because the guard in core (`APP_GUARD`) finds its token verifier here. */
@Global()
@Module({
  imports: [DatabaseModule],
  controllers: [AuthController, UsersController],
  providers: [
    AuthService,
    UsersService,
    PasswordService,
    TokenService,
    UserRepository,
    SessionRepository,
    RequestContextService,
    { provide: TOKEN_VERIFIER, useExisting: TokenService },
  ],
  exports: [TOKEN_VERIFIER],
})
export class IdentityModule {}
