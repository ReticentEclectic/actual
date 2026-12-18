import { generateAccount } from '@actual-app/core/mocks';
import { initServer } from '@actual-app/core/platform/client/connection';
import type { AccountEntity } from '@actual-app/core/types/models';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { accountQueries } from '#accounts';
import {
  configureTestAppStore,
  createTestQueryClient,
  TestProviders,
} from '#mocks';

import { EditAccountTypeModal } from './EditAccountTypeModal';

const { updateAccount } = vi.hoisted(() => ({ updateAccount: vi.fn() }));

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);
vi.mock('#accounts', async importOriginal => ({
  ...(await importOriginal()),
  useUpdateAccountMutation: () => ({ mutate: updateAccount }),
}));

function account(
  name: string,
  overrides: Partial<AccountEntity> = {},
): AccountEntity {
  return { ...generateAccount(name), id: name.toLowerCase(), ...overrides };
}

function renderEdit(target: AccountEntity) {
  initServer({
    'accounts-get': async () => [target],
  });

  const queryClient = createTestQueryClient();
  queryClient.setQueryData(accountQueries.list().queryKey, [target]);
  const store = configureTestAppStore({ queryClient });

  render(
    <TestProviders queryClient={queryClient} store={store}>
      <EditAccountTypeModal accountId={target.id} />
    </TestProviders>,
  );
}

describe('EditAccountTypeModal', () => {
  beforeEach(() => {
    updateAccount.mockClear();
  });

  it('shows the current type and saves a new one', async () => {
    const user = userEvent.setup();
    const visa = account('Visa', { type: 'credit' });
    renderEdit(visa);

    await user.click(await screen.findByLabelText('Type'));
    await user.click(screen.getByRole('button', { name: 'Checking / Cash' }));

    await waitFor(() =>
      expect(updateAccount).toHaveBeenCalledWith({
        account: { id: visa.id, type: 'checking' },
      }),
    );
  });

  it('lets an account with no type stay unset until the user picks one', async () => {
    renderEdit(account('Old Checking'));

    expect(await screen.findByLabelText('Type')).toHaveTextContent('Not set');
    expect(updateAccount).not.toHaveBeenCalled();
  });
});
