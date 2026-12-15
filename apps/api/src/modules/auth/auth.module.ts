import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../users';
import { AuthService } from './application/auth.service';
import { PasswordHasherService } from './domain/password-hasher.service';
import { PASSWORD_RESET_REPOSITORY } from './domain/password-reset.repository';
import { REFRESH_TOKEN_REPOSITORY } from './domain/refresh-token.repository';
import { PasswordResetMongoRepository } from './infrastructure/password-reset.mongo-repository';
import { RefreshTokenMongoRepository } from './infrastructure/refresh-token.mongo-repository';
import {
  PasswordResetDocument,
  PasswordResetSchema,
} from './infrastructure/schemas/password-reset.schema';
import {
  RefreshTokenDocument,
  RefreshTokenSchema,
} from './infrastructure/schemas/refresh-token.schema';
import { AuthController } from './presentation/auth.controller';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: RefreshTokenDocument.name, schema: RefreshTokenSchema },
      { name: PasswordResetDocument.name, schema: PasswordResetSchema },
    ]),
  ],
  controllers: [AuthController],
  providers: [
    PasswordHasherService,
    RefreshTokenMongoRepository,
    {
      provide: REFRESH_TOKEN_REPOSITORY,
      useExisting: RefreshTokenMongoRepository,
    },
    PasswordResetMongoRepository,
    {
      provide: PASSWORD_RESET_REPOSITORY,
      useExisting: PasswordResetMongoRepository,
    },
    AuthService,
  ],
  exports: [PasswordHasherService, AuthService, PASSWORD_RESET_REPOSITORY],
})
export class AuthModule {}
