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
    };
  });

  it('shows reserved-to-pay and a Pay button on a tracked card', () => {
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 1 })}
        />
      </TestProviders>,
    );

    expect(screen.getByText('Reserved to pay')).toBeInTheDocument();
    expect(screen.getByTestId('pay-tracked-card')).toBeInTheDocument();
    expect(screen.getByTestId('card-reserved-to-pay-visa')).toBeInTheDocument();
    expect(screen.getByText('Unfunded debt')).toBeInTheDocument();
    expect(screen.getByTestId('card-unfunded-debt-visa')).toBeInTheDocument();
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
    expect(screen.queryByText('Reserved to pay')).not.toBeInTheDocument();
    expect(screen.queryByText('Unfunded debt')).not.toBeInTheDocument();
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

  it('opens the pay modal', async () => {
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
          options: { accountId: 'visa' },
        },
      }),
    );
  });
});
