import { Body, Controller, Get, Put } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SupportPolicyService } from '../application/support-policy.service';
import { supportPolicyBody } from './support-policy.dto';

@Controller('workspaces/current/support-policy')
export class SupportPolicyController {
  constructor(private readonly policy: SupportPolicyService) {}

  @Get()
  read(@CurrentUser() owner: AuthenticatedUser) {
    return this.policy.read(owner);
  }

  @Put()
  update(
    @CurrentUser() owner: AuthenticatedUser,
    @Body(new ZodValidationPipe(supportPolicyBody)) input: z.infer<typeof supportPolicyBody>,
  ) {
    return this.policy.update(owner, input);
  }
}
