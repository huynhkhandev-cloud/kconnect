import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  facebookWebhookPayloadSchema,
  objectIdSchema,
  zaloWebhookEventSchema,
  type FacebookWebhookPayload,
  type SocialInboundWebhookResponse,
  type ZaloWebhookEvent,
} from '@kconnect/shared';
import type { Request, Response } from 'express';
import { Public, Roles } from '../../../common/auth/auth.decorator';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import type { ChannelConnectivityResult } from '../../../common/channels/channel-adapter.port';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { FacebookChannelAdapter } from '../application/facebook-channel.adapter';
import { ZaloChannelAdapter } from '../application/zalo-channel.adapter';

@Controller('channels')
export class SocialChannelsController {
  constructor(
    private readonly zaloAdapter: ZaloChannelAdapter,
    private readonly facebookAdapter: FacebookChannelAdapter,
  ) {}

  @Post('zalo/webhook/:publicToken')
  @Public()
  @HttpCode(HttpStatus.OK)
  async receiveZaloWebhook(
    @Param('publicToken') publicToken: string,
    @Body(new ZodValidationPipe(zaloWebhookEventSchema)) body: ZaloWebhookEvent,
    @Headers() headers: Record<string, string | undefined>,
    @Req() req: Request & { rawBody?: Buffer },
  ): Promise<SocialInboundWebhookResponse> {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    return this.zaloAdapter.receiveInbound(publicToken, body, headers, rawBody);
  }

  @Get('facebook/webhook/:publicToken')
  @Public()
  async verifyFacebookWebhook(
    @Param('publicToken') publicToken: string,
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') verifyToken: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const verified = await this.facebookAdapter.verifySubscriptionChallenge(
      publicToken,
      mode,
      verifyToken,
      challenge,
    );
    res.status(HttpStatus.OK).type('text/plain').send(verified);
  }

  @Post('facebook/webhook/:publicToken')
  @Public()
  @HttpCode(HttpStatus.OK)
  async receiveFacebookWebhook(
    @Param('publicToken') publicToken: string,
    @Body(new ZodValidationPipe(facebookWebhookPayloadSchema)) body: FacebookWebhookPayload,
    @Headers() headers: Record<string, string | undefined>,
    @Req() req: Request & { rawBody?: Buffer },
  ): Promise<SocialInboundWebhookResponse> {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    return this.facebookAdapter.receiveInbound(publicToken, body, headers, rawBody);
  }

  @Post(':id/zalo/test-connectivity')
  @Roles('admin')
  @RequiresFeature('social_channels')
  @HttpCode(HttpStatus.OK)
  testZaloConnectivity(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<ChannelConnectivityResult> {
    return this.zaloAdapter.testConnectivity(id);
  }

  @Post(':id/facebook/test-connectivity')
  @Roles('admin')
  @RequiresFeature('social_channels')
  @HttpCode(HttpStatus.OK)
  testFacebookConnectivity(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<ChannelConnectivityResult> {
    return this.facebookAdapter.testConnectivity(id);
  }
}
