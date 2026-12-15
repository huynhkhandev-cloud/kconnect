import { Global, Module } from '@nestjs/common';
import { MAIL_PORT } from '../../common/mail/mail.port';
import { CloudflareMailAdapter } from './cloudflare-mail.adapter';

@Global()
@Module({
  providers: [
    CloudflareMailAdapter,
    {
      provide: MAIL_PORT,
      useExisting: CloudflareMailAdapter,
    },
  ],
  exports: [MAIL_PORT, CloudflareMailAdapter],
})
export class MailModule {}
