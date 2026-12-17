import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { ToastProvider } from '@/components/ui';
import { CdpWorkbench } from './CdpWorkbench';

const mockListFields = jest.fn();
const mockListImports = jest.fn();
const mockListCustomers = jest.fn();
const mockListSegments = jest.fn();

jest.mock('../api/cdp.api', () => ({
  CDP_FIELDS_QUERY_KEY: ['cdp', 'fields'],
  CDP_IMPORTS_QUERY_KEY: ['cdp', 'imports'],
  CDP_CUSTOMERS_QUERY_KEY: ['cdp', 'customers'],
  CDP_SEGMENTS_QUERY_KEY: ['cdp', 'segments'],
  listCdpFields: (...args: unknown[]) => mockListFields(...args),
  createCdpField: jest.fn(),
  listCdpImports: (...args: unknown[]) => mockListImports(...args),
  createCdpImport: jest.fn(),
  updateCdpImportMapping: jest.fn(),
  runCdpImport: jest.fn(),
  rollbackCdpImport: jest.fn(),
  listCdpCustomers: (...args: unknown[]) => mockListCustomers(...args),
  listCdpSegments: (...args: unknown[]) => mockListSegments(...args),
  createCdpSegment: jest.fn(),
}));

describe('EPIC-9 CdpWorkbench', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListFields.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0f1',
          workspace_id: '65f1a2b3c4d5e6f7a8b9c0d0',
          key: 'phone',
          label: 'SĐT',
          type: 'phone',
          options: [],
          is_identifier: true,
          is_pii: true,
          is_filterable: true,
          required: false,
          normalizer: 'phone_vn',
          deleted_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    });
    mockListImports.mockResolvedValue({ items: [] });
    mockListCustomers.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0f2',
          status: 'active',
          attributes: { full_name: 'Nguyễn Văn An', phone: '+84901234567' },
          tags: ['vip'],
          createdAt: new Date().toISOString(),
        },
      ],
    });
    mockListSegments.mockResolvedValue({
      items: [
        {
          id: '65f1a2b3c4d5e6f7a8b9c0f3',
          name: 'VIP Customers',
          mode: 'dynamic',
          match: 'all',
          lastCount: 1,
        },
      ],
    });
  });

  it('renders fields, customers, segments, and passes axe-core WCAG 2.1 AA', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <CdpWorkbench />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('SĐT')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Gold Customers/i }));
    await waitFor(() => {
      expect(screen.getByText(/Nguyễn Văn An/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Segments/i }));
    await waitFor(() => {
      expect(screen.getByText('VIP Customers')).toBeInTheDocument();
    });

    const a11y = await axe.run(container);
    expect(a11y.violations).toHaveLength(0);
  });
});
