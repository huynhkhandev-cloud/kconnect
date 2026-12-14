import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AUTH_USER_LOOKUP } from '../../common/auth/auth-user-lookup.port';
import { UsersService } from './application/users.service';
import { USER_REPOSITORY } from './domain/user.repository';
import { UserDocument, UserSchema } from './infrastructure/schemas/user.schema';
import { UserMongoRepository } from './infrastructure/user.mongo-repository';
import { UsersController } from './presentation/users.controller';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: UserDocument.name, schema: UserSchema }])],
  controllers: [UsersController],
  providers: [
    UserMongoRepository,
    {
      provide: USER_REPOSITORY,
      useExisting: UserMongoRepository,
    },
    UsersService,
    {
      provide: AUTH_USER_LOOKUP,
      useExisting: UsersService,
    },
  ],
  exports: [USER_REPOSITORY, UsersService, AUTH_USER_LOOKUP],
})
export class UsersModule {}
