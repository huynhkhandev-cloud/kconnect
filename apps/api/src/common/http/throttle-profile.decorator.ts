import { SetMetadata } from '@nestjs/common';

export const THROTTLE_PROFILE_KEY = 'kconnect:throttle_profile';

export type ThrottleProfileName = 'login' | 'general';

export const ThrottleProfile = (profile: ThrottleProfileName): MethodDecorator & ClassDecorator =>
  SetMetadata(THROTTLE_PROFILE_KEY, profile);
