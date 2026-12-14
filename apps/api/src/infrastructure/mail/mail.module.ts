import { Global, Module } from '@nestjs/common';
import { MAIL_PORT } from '../../common/mail/mail.port';
import { SmtpMailAdapter } from './smtp-mail.adapter';

@Global()
@Module({
  providers: [
    SmtpMailAdapter,
    {
      provide: MAIL_PORT,
      useExisting: SmtpMailAdapter,
    },
  ],
  exports: [MAIL_PORT, SmtpMailAdapter],
})
export class MailModule {}
