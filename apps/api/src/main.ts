import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApplication } from './bootstrap.util';
import { AppConfigService } from './common/config/app-config.service';

const SHUTDOWN_TIMEOUT_MS = 15_000;

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });
  configureApplication(app);

  let isShuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    const forceExitTimer = setTimeout(() => {
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    void app
      .close()
      .then(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      })
      .catch(() => {
        clearTimeout(forceExitTimer);
        process.exit(signal === 'SIGTERM' ? 1 : 1);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  const config = app.get(AppConfigService);
  await app.listen(config.get('PORT'));
}

void bootstrap();
