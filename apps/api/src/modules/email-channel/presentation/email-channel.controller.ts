import { Body, Controller, Headers, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  inboundEmailWebhookRequestSchema,
  objectIdSchema,
  type InboundEmailWebhookRequest,
  type InboundEmailWebhookResponse,
} from '@kconnect/shared';
import type { Request } from 'express';
import { Public, Roles } from '../../../common/auth/auth.decorator';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import type { ChannelConnectivityResult } from '../../../common/channels/channel-adapter.port';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { EmailChannelAdapter } from '../application/email-channel.adapter';

@Controller('channels')
export class EmailChannelController {
  constructor(private readonly emailAdapter: EmailChannelAdapter) {}

  @Post('email/inbound/:publicToken')
  @Public()
  @HttpCode(HttpStatus.OK)
  async receiveInboundEmail(
    @Param('publicToken') publicToken: string,
    @Body(new ZodValidationPipe(inboundEmailWebhookRequestSchema))
    body: InboundEmailWebhookRequest,
    @Headers() headers: Record<string, string | undefined>,
    @Req() req: Request & { rawBody?: Buffer },
  ): Promise<InboundEmailWebhookResponse> {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    return this.emailAdapter.receiveInbound(publicToken, body, headers, rawBody);
  }

  @Post(':id/email/test-connectivity')
  @Roles('admin')
  @RequiresFeature('email_channel')
  @HttpCode(HttpStatus.OK)
  async testEmailConnectivity(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<ChannelConnectivityResult> {
    return this.emailAdapter.testConnectivity(id);
  }
}
