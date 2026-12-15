import { Global, Module } from '@nestjs/common';
import { TOKEN_VERIFIER } from '../../core/auth/auth-user';
import { CITY_ACCESS, CityScopeGuard } from '../../core/auth/city-scope';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { AuditModule } from '../audit/audit.module';
import { CitiesModule } from '../cities/cities.module';
import { AuthController } from './controllers/auth.controller';
import { UsersController } from './controllers/users.controller';
import { SessionRepository } from './repositories/session.repository';
import { UserCityRoleRepository } from './repositories/user-city-role.repository';
import { UserRepository } from './repositories/user.repository';
import { BootstrapAdminService } from './services/bootstrap-admin.service';
import { AuthService } from './services/auth.service';
import { CityAccessService } from './services/city-access.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';
import { UsersService } from './services/users.service';

/** Global because the guards in core find the token verifier and the city access rules here. */
@Global()
@Module({
  imports: [DatabaseModule, AuditModule, CitiesModule],
  controllers: [AuthController, UsersController],
  providers: [
    AuthService,
    BootstrapAdminService,
    UsersService,
    PasswordService,
    TokenService,
    UserRepository,
    SessionRepository,
    UserCityRoleRepository,
    CityAccessService,
    CityScopeGuard,
    RequestContextService,
    { provide: TOKEN_VERIFIER, useExisting: TokenService },
    { provide: CITY_ACCESS, useExisting: CityAccessService },
  ],
  exports: [TOKEN_VERIFIER, CITY_ACCESS, CityScopeGuard],
})
export class IdentityModule {}
