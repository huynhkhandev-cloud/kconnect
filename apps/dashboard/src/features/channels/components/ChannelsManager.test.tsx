import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelEmbedSnippetResponse, ChannelResponse } from '@kconnect/shared';
import { AppProviders } from '@/components/providers/AppProviders';
import * as channelsApi from '../api/channels.api';
import { ChannelsManager } from './ChannelsManager';

jest.mock('../api/channels.api');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/settings/channels',
  useSearchParams: () => new URLSearchParams(),
}));

const mockedApi = jest.mocked(channelsApi);

const CREATED_CHANNEL: ChannelResponse = {
  id: '6571a0ee0000000000000010',
  name: 'Storefront Chat',
  type: 'web_chat',
  public_token: 'ch_pub_0123456789abcdef0123456789abcdef',
  has_identity_secret: true,
  allowed_origins: ['https://shop.example.com'],
  is_identity_verification_required: false,
  requires_consent: false,
  default_team_id: null,
  business_hours_id: null,
  widget_settings: {
    primary_color: '#0f766e',
    greeting: 'Hello shopper!',
    offline_message: 'Leave us a message.',
    position: 'right',
    locale_default: 'en',
    show_agent_avatars: true,
    pre_chat_form: { is_enabled: false, fields: [] },
  },
  is_active: true,
  created_at: '2026-12-14T10:00:00.000Z',
  updated_at: '2026-12-14T10:00:00.000Z',
};

const EMBED_SNIPPET: ChannelEmbedSnippetResponse = {
  channel_id: CREATED_CHANNEL.id,
  public_token: CREATED_CHANNEL.public_token,
  script_url: 'http://localhost:4000/widget/v1/loader.js',
  snippet: `<script>\n  window.kconnectSettings = {\n    channel_token: "${CREATED_CHANNEL.public_token}",\n    locale: "en",\n    position: "right"\n  };\n</script>\n<script async src="http://localhost:4000/widget/v1/loader.js"></script>`,
};

describe('FR-CHN-001 & T1.1.3 Channels admin UI', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('rejects wildcard origins, creates a channel with live preview, and copies the embed snippet', async () => {
    const user = userEvent.setup();
    const writeTextSpy = jest.spyOn(navigator.clipboard, 'writeText');
    let storedChannels: ChannelResponse[] = [];
    mockedApi.listChannels.mockImplementation(() => Promise.resolve(storedChannels));
    mockedApi.createChannel.mockImplementation(async () => {
      storedChannels = [CREATED_CHANNEL];
      return CREATED_CHANNEL;
    });
    mockedApi.getChannelEmbedSnippet.mockResolvedValue(EMBED_SNIPPET);

    render(
      <AppProviders initialLocale="en">
        <ChannelsManager />
      </AppProviders>,
    );

    expect(await screen.findByText('No channels configured')).toBeInTheDocument();

    // Open create modal
    await user.click(screen.getAllByRole('button', { name: /new channel/i })[0]!);
    await user.type(screen.getByLabelText(/channel name/i), 'Storefront Chat');

    // Attempt wildcard origin -> blocked client-side
    const originsField = screen.getByLabelText(/allowed origins/i);
    await user.clear(originsField);
    await user.type(originsField, '*');
    await user.click(screen.getByRole('button', { name: /save channel/i }));
    expect(await screen.findByText(/without wildcards/i)).toBeInTheDocument();
    expect(mockedApi.createChannel).not.toHaveBeenCalled();

    // Fix origin & greeting -> live preview updates and submit succeeds
    await user.clear(originsField);
    await user.type(originsField, 'https://shop.example.com');
    const greetingField = screen.getByLabelText(/greeting message/i);
    await user.clear(greetingField);
    await user.type(greetingField, 'Hello shopper!');
    expect(screen.getByText('Hello shopper!')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /save channel/i }));

    await waitFor(() => {
      expect(mockedApi.createChannel).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Storefront Chat')).toBeInTheDocument();
    expect(screen.getByText(CREATED_CHANNEL.public_token)).toBeInTheDocument();

    // Open embed snippet modal and copy snippet
    await user.click(screen.getByRole('button', { name: /embed snippet/i }));
    expect(await screen.findByText(/window\.kconnectSettings/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /copy snippet/i }));

    await waitFor(() => {
      expect(writeTextSpy).toHaveBeenCalledWith(EMBED_SNIPPET.snippet);
    });
  });
});
