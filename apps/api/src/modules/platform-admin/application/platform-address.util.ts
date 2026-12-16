import type { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';

export function platformAddress(config: AppConfigService, address: string | undefined) {
  const allowlist = config
    .get('PLATFORM_ADMIN_IP_ALLOWLIST')
    ?.split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);
  const ip = address?.replace(/^::ffff:/, '') ?? '';
  if (allowlist?.length && !allowlist.includes(ip)) {
    throw new AppError('forbidden', 'Platform access is unavailable from this address');
  }
  return ip;
}
