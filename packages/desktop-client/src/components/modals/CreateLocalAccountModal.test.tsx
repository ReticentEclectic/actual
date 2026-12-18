import { initServer } from '@actual-app/core/platform/client/connection';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { accountQueries } from '#accounts';
import {
  configureTestAppStore,
  createTestQueryClient,
  TestProviders,
} from '#mocks';

import { CreateLocalAccountModal } from './CreateLocalAccountModal';

const { createAccount } = vi.hoisted(() => ({ createAccount: vi.fn() }));

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);
vi.mock('#accounts', async importOriginal => ({
  ...(await importOriginal()),
  useCreateAccountMutation: () => ({ mutate: createAccount }),
}));
vi.mock('#hooks/useNavigate', () => ({
  useNavigate: () => vi.fn(),
}));
vi.mock('#hooks/useSyncServerStatus', () => ({
  useSyncServerStatus: () => 'no-server',
}));
vi.mock('@actual-app/components/hooks/useResponsive', () => ({
  useResponsive: () => ({ isNarrowWidth: false }),
}));

function renderCreate() {
  initServer({
    'accounts-get': async () => [],
    'account-groups-get': async () => [],
  });

  const queryClient = createTestQueryClient();
  queryClient.setQueryData(accountQueries.list().queryKey, []);
  const store = configureTestAppStore({ queryClient });

  render(
    <TestProviders queryClient={queryClient} store={store}>
      <CreateLocalAccountModal />
    </TestProviders>,
  );
}

describe('CreateLocalAccountModal type picker', () => {
  beforeEach(() => {
    createAccount.mockClear();
  });

  it('says off budget cannot be changed later, not type', async () => {
    renderCreate();

    expect(
      await screen.findByText(/Off budget cannot be changed later/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/This cannot be changed later/i),
    ).not.toBeInTheDocument();
  });

  it('creates an account as Checking / Cash by default', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.type(await screen.findByLabelText('Name:'), 'Everyday');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(createAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Everyday',
          type: 'checking',
          offBudget: false,
        }),
        expect.anything(),
      ),
    );
  });

  it('creates a credit card without flipping off-budget', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.type(await screen.findByLabelText('Name:'), 'Visa');
    await user.click(screen.getByRole('button', { name: 'Type:' }));
    await user.click(screen.getByRole('button', { name: 'Credit Card' }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(createAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Visa',
          type: 'credit',
          offBudget: false,
        }),
        expect.anything(),
      ),
    );
  });
});
