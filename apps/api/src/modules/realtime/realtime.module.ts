import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { TicketsModule } from '../tickets';
import { UsersModule } from '../users';
import { PresenceService } from './application/presence.service';
import { RealtimeEventsListener } from './application/realtime-events.listener';
import { REALTIME_EMITTER } from './domain/realtime-emitter.port';
import { AgentGateway } from './presentation/agent.gateway';
import { SocketRealtimeEmitter } from './presentation/socket-realtime.emitter';
import { WidgetGateway } from './presentation/widget.gateway';

@Module({
  imports: [UsersModule, ChannelsModule, ContactsModule, TicketsModule],
  providers: [
    SocketRealtimeEmitter,
    {
      provide: REALTIME_EMITTER,
      useExisting: SocketRealtimeEmitter,
    },
    PresenceService,
    RealtimeEventsListener,
    AgentGateway,
    WidgetGateway,
  ],
  exports: [PresenceService, REALTIME_EMITTER],
})
export class RealtimeModule {}
