import { useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { InitialFocus } from '@actual-app/components/initial-focus';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import type { AccountEntity } from '@actual-app/core/types/models';
import { v4 as uuidv4 } from 'uuid';

import { AccountAutocomplete } from '#components/autocomplete/AccountAutocomplete';
import { Modal, ModalCloseButton, ModalHeader } from '#components/common/Modal';
import { AmountInput } from '#components/util/AmountInput';
import { useAccounts } from '#hooks/useAccounts';
import { useFormat } from '#hooks/useFormat';
import { usePayees } from '#hooks/usePayees';
import type { Modal as ModalType } from '#modals/modalsSlice';
import { popModal } from '#modals/modalsSlice';
import { useDispatch } from '#redux';

type DebtPaymentModalProps = Extract<
  ModalType,
  { name: 'debt-payment' }
>['options'];

export function DebtPaymentModal({
  accountId,
  accountName,
  defaultAmount,
}: DebtPaymentModalProps) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const format = useFormat();
  const { data: accounts = [] } = useAccounts();
  const { data: payees = [] } = usePayees();

  const hiddenAccounts = useMemo(
    () =>
      accounts
        .filter(account => account.offbudget || account.id === accountId)
        .map(account => account.id),
    [accounts, accountId],
  );

  const sourceAccounts = useMemo(
    () =>
      accounts.filter(
        account =>
          !account.closed && !account.offbudget && account.id !== accountId,
      ),
    [accounts, accountId],
  );

  const [sourceAccountId, setSourceAccountId] = useState<
    AccountEntity['id'] | null
  >(sourceAccounts[0]?.id ?? null);
  const [amount, setAmount] = useState(Math.max(0, defaultAmount));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const transferPayee = payees.find(p => p.transfer_acct === accountId);

  const onSubmit = async () => {
    if (!sourceAccountId || amount <= 0 || !transferPayee) {
      setError(
        !transferPayee
          ? t('Could not find a transfer payee for this account.')
          : t('Choose a source account and a positive amount.'),
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await send('transactions-batch-update', {
        added: [
          {
            id: uuidv4(),
            account: sourceAccountId,
            amount: -amount,
            payee: transferPayee.id,
            date: monthUtils.currentDay(),
            cleared: false,
            is_debt_payment: true,
          },
        ],
      });
      dispatch(popModal());
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t('Could not create the debt payment.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal name="debt-payment">
      {({ state: { close } }) => (
        <>
          <ModalHeader
            title={t('Pay {{accountName}}', { accountName })}
            rightContent={<ModalCloseButton onPress={close} />}
          />
          <View style={{ gap: 16, padding: '0 4px 8px' }}>
            <Text style={{ color: theme.pageTextLight, ...styles.smallText }}>
              <Trans>
                Creates a debt-payment transfer from the source account. Payment
                Available is spent Funded first, then Planned.
              </Trans>
            </Text>

            <View style={{ gap: 6 }}>
              <Text style={{ fontWeight: 600 }}>
                <Trans>From account</Trans>
              </Text>
              <AccountAutocomplete
                value={sourceAccountId}
                includeClosedAccounts={false}
                hiddenAccounts={hiddenAccounts}
                onSelect={id => {
                  if (id) {
                    setSourceAccountId(id);
                  }
                }}
                inputProps={{
                  placeholder: t('Select account…'),
                }}
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ fontWeight: 600 }}>
                <Trans>Amount</Trans>
              </Text>
              <InitialFocus>
                <AmountInput
                  value={amount}
                  onUpdate={setAmount}
                  style={{ width: 160 }}
                />
              </InitialFocus>
              <Text style={{ color: theme.pageTextLight, ...styles.smallText }}>
                {t('Suggested: {{amount}}', {
                  amount: format(defaultAmount, 'financial'),
                })}
              </Text>
            </View>

            {error && (
              <Text style={{ color: theme.errorText, ...styles.smallText }}>
                {error}
              </Text>
            )}

            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'flex-end',
                gap: 8,
              }}
            >
              <Button variant="bare" onPress={close}>
                <Trans>Cancel</Trans>
              </Button>
              <Button
                variant="primary"
                isDisabled={submitting || amount <= 0 || !sourceAccountId}
                onPress={() => {
                  void onSubmit();
                }}
              >
                <Trans>Pay card</Trans>
              </Button>
            </View>
          </View>
        </>
      )}
    </Modal>
  );
}
