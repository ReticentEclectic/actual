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

import { AccountMenuModal } from './AccountMenuModal';

const { updateAccount } = vi.hoisted(() => ({ updateAccount: vi.fn() }));

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);
vi.mock('#accounts', async importOriginal => ({
  ...(await importOriginal()),
  useUpdateAccountMutation: () => ({ mutate: updateAccount }),
}));
vi.mock('#hooks/useNotes', () => ({
  useNotes: () => null,
}));
vi.mock('#hooks/useSyncedPref', () => ({
  useSyncedPref: () => [undefined, vi.fn()],
}));
vi.mock('@actual-app/components/hooks/useResponsive', () => ({
  useResponsive: () => ({ isNarrowWidth: true }),
}));

function account(
  name: string,
  overrides: Partial<AccountEntity> = {},
): AccountEntity {
  return { ...generateAccount(name), id: name.toLowerCase(), ...overrides };
}

function renderMenu(target: AccountEntity, extras: AccountEntity[] = []) {
  const accounts = [target, ...extras];
  initServer({
    'accounts-get': async () => accounts,
  });

  const queryClient = createTestQueryClient();
  queryClient.setQueryData(accountQueries.list().queryKey, accounts);
  const store = configureTestAppStore({ queryClient });

  render(
    <TestProviders queryClient={queryClient} store={store}>
      <AccountMenuModal
        accountId={target.id}
        onSave={vi.fn()}
        onCloseAccount={vi.fn()}
        onReopenAccount={vi.fn()}
        onEditNotes={vi.fn()}
      />
    </TestProviders>,
  );
}

describe('AccountMenuModal account type', () => {
  beforeEach(() => {
    updateAccount.mockClear();
  });

  it('lets the user change type on an existing account', async () => {
    const user = userEvent.setup();
    const visa = account('Visa', { type: 'credit' });
    renderMenu(visa);

    await user.click(
      await screen.findByRole('button', { name: 'Credit Card' }),
    );
    await user.click(screen.getByRole('button', { name: 'Checking / Cash' }));

    await waitFor(() =>
      expect(updateAccount).toHaveBeenCalledWith({
        account: { id: visa.id, type: 'checking' },
      }),
    );
  });

  it('shows Not set when type is empty', async () => {
    renderMenu(account('Bank of America'));

    expect(
      await screen.findByRole('button', { name: 'Not set' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Enable credit card tracking' }),
    ).not.toBeInTheDocument();
  });
});

describe('AccountMenuModal credit card tracking', () => {
  beforeEach(() => {
    updateAccount.mockClear();
  });

  it('lets the user turn tracking on for an on-budget card', async () => {
    const user = userEvent.setup();
    const visa = account('Visa', { type: 'credit' });
    renderMenu(visa);

    await user.click(
      await screen.findByRole('button', {
        name: 'Enable credit card tracking',
      }),
    );

    await waitFor(() =>
      expect(updateAccount).toHaveBeenCalledWith({
        account: { ...visa, debt_tracking: 1 },
      }),
    );
  });

  it('hides tracking on checking accounts', async () => {
    renderMenu(account('Bank of America', { type: 'checking' }));

    expect(
      await screen.findByRole('button', { name: 'Set account group' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Enable credit card tracking' }),
    ).not.toBeInTheDocument();
  });

  it('hides tracking on savings accounts', async () => {
    renderMenu(account('Ally Savings', { type: 'savings' }));

    expect(
      await screen.findByRole('button', { name: 'Set account group' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Enable credit card tracking' }),
    ).not.toBeInTheDocument();
  });

  it('hides tracking on closed cards', async () => {
    renderMenu(account('Old Visa', { type: 'credit', closed: 1 }));

    expect(
      await screen.findByRole('button', { name: 'Set account group' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Enable credit card tracking' }),
    ).not.toBeInTheDocument();
  });

  it('hides tracking on off-budget cards', async () => {
    renderMenu(account('Brokerage', { type: 'credit', offbudget: 1 }));

    expect(
      await screen.findByRole('button', { name: 'Set account group' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Enable credit card tracking' }),
    ).not.toBeInTheDocument();
  });

  it('offers Pay card when tracking is on', async () => {
    renderMenu(account('Visa', { type: 'credit', debt_tracking: 1 }));

    expect(
      await screen.findByRole('button', { name: 'Pay card' }),
    ).toBeInTheDocument();
  });

  it('hides Pay card when tracking is off', async () => {
    renderMenu(account('Visa', { type: 'credit', debt_tracking: 0 }));

    expect(
      await screen.findByRole('button', {
        name: 'Enable credit card tracking',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pay card' }),
    ).not.toBeInTheDocument();
  });

  it('turns tracking off again on a tracked on-budget card', async () => {
    const user = userEvent.setup();
    const visa = account('Visa', { type: 'credit', debt_tracking: 1 });
    renderMenu(visa, [account('Amex', { type: 'credit' })]);

    await user.click(
      await screen.findByRole('button', {
        name: 'Disable credit card tracking',
      }),
    );

    await waitFor(() =>
      expect(updateAccount).toHaveBeenCalledWith({
        account: { ...visa, debt_tracking: 0 },
      }),
    );
  });
});
