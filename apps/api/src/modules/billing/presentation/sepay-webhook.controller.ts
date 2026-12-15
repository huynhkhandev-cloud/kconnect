import { Body, Controller, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../../common/auth/auth.decorator';
import { AppError } from '../../../common/errors/app-error.util';
import { SkipEnvelope } from '../../../common/http/envelope.decorator';
import { SepayPaymentService } from '../application/sepay-payment.service';

const MAX_SEPAY_WEBHOOK_BODY_BYTES = 64 * 1024; // 64 KB per docs/19 §5.1

@Controller('webhooks')
export class SepayWebhookController {
  constructor(private readonly sepayService: SepayPaymentService) {}

  /**
   * Public SePay bank-transfer webhook endpoint (docs/19 §5).
   * Returns `200 {"success": true}` (unwrapped via @SkipEnvelope) on every accepted delivery.
   */
  @Public()
  @SkipEnvelope()
  @Post('sepay')
  @HttpCode(HttpStatus.OK)
  async receiveSepayWebhook(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | undefined>,
    @Req() req: Request & { rawBody?: Buffer },
  ): Promise<{ success: true }> {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body ?? {});
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_SEPAY_WEBHOOK_BODY_BYTES) {
      throw new AppError('payload_too_large', 'SePay webhook payload exceeds 64 KB limit');
    }

    await this.sepayService.handleWebhook({
      rawBody,
      body,
      authHeader: headers.authorization,
      signatureHeader: headers['x-sepay-signature'],
      timestampHeader: headers['x-sepay-timestamp'],
      clientIp: req.ip,
    });

    return { success: true };
  }
}
