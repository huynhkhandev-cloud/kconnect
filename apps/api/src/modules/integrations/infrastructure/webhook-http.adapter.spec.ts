import { lookup, type LookupAllOptions, type LookupAddress } from 'node:dns';
import { lookupWebhookHost } from './webhook-http.adapter';

jest.mock('node:dns', () => ({
  ...jest.requireActual<typeof import('node:dns')>('node:dns'),
  lookup: jest.fn(),
}));

describe('FR-INT-002 webhook DNS validation', () => {
  it('blocks mixed public and private answers and connects only to validated addresses', () => {
    const callback = jest.fn();
    const address = { address: '93.184.216.34', family: 4 };
    type ResolveAll = (
      host: string,
      options: LookupAllOptions,
      done: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
    ) => void;
    const resolver = jest.mocked(lookup as ResolveAll);
    resolver.mockImplementationOnce((_host, _opts, done) =>
      done(null, [address, { address: '::ffff:127.0.0.1', family: 6 }]),
    );
    lookupWebhookHost('hooks.example.org', { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(expect.any(Error), '', 0);
    resolver.mockImplementationOnce((_host, _opts, done) => done(null, [address]));
    lookupWebhookHost('hooks.example.org', { all: false }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, address.address, 4);
  });
});
