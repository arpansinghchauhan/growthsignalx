import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CurrentUser } from '../../../core/auth/current-user.decorator';
import { Roles } from '../../../core/auth/roles.decorator';
import { ApiEnvelope } from '../../../core/docs/api-envelope.decorator';
import { Audited } from '../../audit/decorators/audit.decorator';
import {
  CreateUserDto,
  ListUsersQueryDto,
  SetUserCitiesDto,
  UpdateUserDto,
  UserCitiesDto,
  UserPageDto,
} from '../dto/user-admin.dto';
import { UserDto } from '../dto/user.dto';
import { UsersService } from '../services/users.service';

@Roles('admin')
@ApiTags('admin users')
@Controller('admin/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List users' })
  @ApiEnvelope(UserPageDto)
  list(@Query() query: ListUsersQueryDto): Promise<UserPageDto> {
    return this.users.list(query);
  }

  @Post()
  @Audited('identity.user.create', 'User')
  @ApiOperation({ summary: 'Create a user; they must change the password at first login' })
  @ApiEnvelope(UserDto, { status: 201 })
  create(@Body() dto: CreateUserDto): Promise<UserDto> {
    return this.users.create(dto);
  }

  @Patch(':id')
  @Audited('identity.user.update', 'User')
  @ApiOperation({ summary: 'Change name, role or active flag' })
  @ApiEnvelope(UserDto)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto): Promise<UserDto> {
    return this.users.update(id, dto);
  }

  @Put(':id/cities')
  @Audited('identity.user.setCities', 'User')
  @ApiOperation({ summary: 'Set the cities an editor or viewer may work on' })
  @ApiEnvelope(UserCitiesDto)
  setCities(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetUserCitiesDto,
  ): Promise<UserCitiesDto> {
    return this.users.setCities(id, dto);
  }

  @Delete(':id')
  @Audited('identity.user.delete', 'User')
  @HttpCode(200)
  @ApiOperation({ summary: 'Soft-delete a user (not yourself, not the last admin)' })
  async remove(
    @CurrentUser() caller: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<null> {
    await this.users.remove(caller, id);
    return null;
  }
}
