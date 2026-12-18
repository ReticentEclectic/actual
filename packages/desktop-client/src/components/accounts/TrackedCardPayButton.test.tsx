import { generateAccount } from '@actual-app/core/mocks';
import type { AccountEntity } from '@actual-app/core/types/models';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { TestProviders } from '#mocks';
import { pushModal } from '#modals/modalsSlice';

import { TrackedCardPayButton } from './TrackedCardPayButton';

const { dispatch } = vi.hoisted(() => ({ dispatch: vi.fn() }));

vi.mock('#redux', async importOriginal => ({
  ...(await importOriginal()),
  useDispatch: () => dispatch,
}));

vi.mock('#queries/liveQuery', () => ({
  liveQuery: () => ({ unsubscribe: vi.fn() }),
}));

vi.mock('@actual-app/core/platform/client/connection', () => ({
  send: vi.fn(),
}));

let sheetValues: Record<string, number | null> = {};

vi.mock('#hooks/useSheetValue', () => ({
  useSheetValue: (binding: string | { name: string }) => {
    const name = typeof binding === 'string' ? binding : binding.name;
    return sheetValues[name] ?? 0;
  },
}));

function account(
  name: string,
  overrides: Partial<AccountEntity> = {},
): AccountEntity {
  return { ...generateAccount(name), id: name.toLowerCase(), ...overrides };
}

describe('TrackedCardPayButton', () => {
  beforeEach(() => {
    dispatch.mockClear();
    sheetValues = {
      'card-reserved-visa': 4000,
      'card-debt-visa': 350000,
      'card-funded-remaining-visa': 4000,
      'card-planned-remaining-visa': 0,
    };
  });

  it('shows unfunded debt, payment Available, Funded vs Planned, and pay CTAs', () => {
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 1 })}
        />
      </TestProviders>,
    );

    expect(screen.getByText('Unfunded debt')).toBeInTheDocument();
    expect(screen.getByText('Payment Available')).toBeInTheDocument();
    expect(screen.getByText('Funded')).toBeInTheDocument();
    expect(screen.getByText('Planned')).toBeInTheDocument();
    expect(screen.getByTestId('pay-tracked-card')).toBeInTheDocument();
    expect(screen.getByTestId('card-reserved-to-pay-visa')).toBeInTheDocument();
    expect(screen.getByTestId('card-unfunded-debt-visa')).toBeInTheDocument();
    expect(
      screen.getByTestId('card-funded-remaining-visa'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('card-planned-remaining-visa'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('pay-tracked-card-unfunded')).toBeInTheDocument();
    expect(screen.getByTestId('card-paydown-plan')).toBeInTheDocument();
    expect(screen.queryByText('Budgeted')).not.toBeInTheDocument();
  });

  it('hides the CTA when tracking is off', () => {
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 0 })}
        />
      </TestProviders>,
    );

    expect(screen.queryByTestId('pay-tracked-card')).not.toBeInTheDocument();
    expect(screen.queryByText('Payment Available')).not.toBeInTheDocument();
    expect(screen.queryByText('Unfunded debt')).not.toBeInTheDocument();
    expect(screen.queryByTestId('card-paydown-plan')).not.toBeInTheDocument();
  });

  it('hides the CTA on a closed tracked card', () => {
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', {
            type: 'credit',
            debt_tracking: 1,
            closed: 1,
          })}
        />
      </TestProviders>,
    );

    expect(screen.queryByTestId('pay-tracked-card')).not.toBeInTheDocument();
  });

  it('opens the pay modal with reserved as the default amount', async () => {
    const user = userEvent.setup();
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 1 })}
        />
      </TestProviders>,
    );

    await user.click(screen.getByTestId('pay-tracked-card'));

    expect(dispatch).toHaveBeenCalledWith(
      pushModal({
        modal: {
          name: 'pay-tracked-card',
          options: { accountId: 'visa', defaultAmount: 4000 },
        },
      }),
    );
  });

  it('opens pay unfunded with reserved plus unfunded', async () => {
    const user = userEvent.setup();
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 1 })}
        />
      </TestProviders>,
    );

    await user.click(screen.getByTestId('pay-tracked-card-unfunded'));

    expect(dispatch).toHaveBeenCalledWith(
      pushModal({
        modal: {
          name: 'pay-tracked-card',
          options: { accountId: 'visa', defaultAmount: 354000 },
        },
      }),
    );
  });

  it('hides pay unfunded when there is no unfunded debt', () => {
    sheetValues['card-debt-visa'] = 0;
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 1 })}
        />
      </TestProviders>,
    );

    expect(
      screen.queryByTestId('pay-tracked-card-unfunded'),
    ).not.toBeInTheDocument();
  });

  it('opens the paydown plan editor without a Planned assign field', async () => {
    const user = userEvent.setup();
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 1 })}
        />
      </TestProviders>,
    );

    await user.click(screen.getByTestId('card-paydown-plan-edit'));
    expect(
      screen.getByText('Monthly extra (Planned target)'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Assign Planned dollars on the budget Card payments rows — not here.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('card-planned-input-visa'),
    ).not.toBeInTheDocument();
  });
});
