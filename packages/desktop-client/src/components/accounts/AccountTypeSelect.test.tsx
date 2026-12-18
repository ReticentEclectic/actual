import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { TestProviders } from '#mocks';

import { AccountTypeSelect } from './AccountTypeSelect';

describe('AccountTypeSelect', () => {
  it('lists the old type picker options', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TestProviders>
        <AccountTypeSelect value="checking" onChange={onChange} />
      </TestProviders>,
    );

    await user.click(screen.getByRole('button', { name: 'Checking / Cash' }));

    expect(
      screen.getByRole('button', { name: 'Checking / Cash' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Savings' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Credit Card' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Investment' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Mortgage' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Debt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Other' })).toBeInTheDocument();
  });

  it('shows Not set when the stored type is empty', () => {
    render(
      <TestProviders>
        <AccountTypeSelect value={null} onChange={vi.fn()} />
      </TestProviders>,
    );

    expect(screen.getByRole('button', { name: 'Not set' })).toBeInTheDocument();
  });

  it('reports the chosen stored value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TestProviders>
        <AccountTypeSelect value="checking" onChange={onChange} />
      </TestProviders>,
    );

    await user.click(screen.getByRole('button', { name: 'Checking / Cash' }));
    await user.click(screen.getByRole('button', { name: 'Credit Card' }));

    expect(onChange).toHaveBeenCalledWith('credit');
  });
});
