import { useState } from 'react';
import type { FormEvent } from 'react';
import { Form } from 'react-aria-components';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { FormError } from '@actual-app/components/form-error';
import { InitialFocus } from '@actual-app/components/initial-focus';
import { Paragraph } from '@actual-app/components/paragraph';
import { styles } from '@actual-app/components/styles';
import { spacing } from '@actual-app/components/tokens';
import { View } from '@actual-app/components/view';
import { isCreditCardTrackingEnabled } from '@actual-app/core/shared/account-tracking';
import * as monthUtils from '@actual-app/core/shared/months';
import type { IntegerAmount } from '@actual-app/core/shared/util';

import { usePayTrackedCardMutation } from '#accounts';
import { AccountAutocomplete } from '#components/autocomplete/AccountAutocomplete';
import { Modal, ModalCloseButton, ModalHeader } from '#components/common/Modal';
import { FormField, FormLabel } from '#components/forms';
import { AmountInput } from '#components/util/AmountInput';
import { useAccount } from '#hooks/useAccount';
import { useAccounts } from '#hooks/useAccounts';
import { SheetNameProvider } from '#hooks/useSheetName';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import type { Modal as ModalType } from '#modals/modalsSlice';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

type PayTrackedCardModalProps = Extract<
  ModalType,
  { name: 'pay-tracked-card' }
>['options'];

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function PayTrackedCardForm({
  accountId,
  defaultAmount,
  onClose,
}: PayTrackedCardModalProps & { onClose: () => void }) {
  const { t } = useTranslation();
  const account = useAccount(accountId);
  const { data: accounts = [] } = useAccounts();
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);
  const reserved =
    useSheetValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>(
      bindings.cardReserved(accountId),
    ) ?? 0;
  const uncovered =
    useSheetValue<'envelope-budget' | 'tracking-budget', 'card-debt'>(
      bindings.cardDebt(accountId),
    ) ?? 0;
  const maxPay = reserved + uncovered;
  const suggested = defaultAmount ?? (reserved > 0 ? reserved : uncovered);
  const { mutate: payCard, isPending } = usePayTrackedCardMutation();

  const sourceAccounts = accounts.filter(
    candidate =>
      !candidate.closed && !candidate.offbudget && candidate.id !== accountId,
  );
  const defaultSourceId =
    sourceAccounts.find(candidate => candidate.type === 'checking')?.id ??
    sourceAccounts[0]?.id ??
    '';

  const [fromAccountId, setFromAccountId] = useState(defaultSourceId);
  const [amount, setAmount] = useState<IntegerAmount>(
    Math.min(Math.max(0, suggested), maxPay || suggested),
  );
  const [prevMaxPay, setPrevMaxPay] = useState(maxPay);
  const [hasSourceError, setHasSourceError] = useState(false);
  const [hasAmountError, setHasAmountError] = useState(false);

  if (!fromAccountId && defaultSourceId) {
    setFromAccountId(defaultSourceId);
  }
  if (maxPay !== prevMaxPay) {
    setPrevMaxPay(maxPay);
    setAmount(Math.min(Math.max(0, suggested), maxPay || suggested));
  }

  if (!account || !isCreditCardTrackingEnabled(account)) {
    return null;
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const sourceMissing = !fromAccountId;
    const amountInvalid = amount <= 0 || amount > maxPay;
    setHasSourceError(sourceMissing);
    setHasAmountError(amountInvalid);
    if (sourceMissing || amountInvalid) {
      return;
    }

    payCard({
      accountId,
      fromAccountId,
      amount,
    });
    onClose();
  };

  return (
    <Form onSubmit={submit}>
      <Paragraph>
        <Trans>
          Pay this card. Payments spend reserved money first; anything extra
          reduces uncovered.
        </Trans>
      </Paragraph>
      <FormField style={{ marginBottom: spacing.lg }}>
        <FormLabel title={t('Pay from')} htmlFor="pay-tracked-card-from" />
        <AccountAutocomplete
          includeClosedAccounts={false}
          hiddenAccounts={[
            accountId,
            ...accounts.filter(candidate => candidate.offbudget).map(a => a.id),
          ]}
          value={fromAccountId}
          inputProps={{
            id: 'pay-tracked-card-from',
            placeholder: t('Select account...'),
          }}
          onSelect={id => {
            setFromAccountId(id ?? '');
            if (id) {
              setHasSourceError(false);
            }
          }}
        />
        {hasSourceError && (
          <FormError style={{ marginTop: spacing.sm }}>
            <Trans>Choose an on-budget account to pay from</Trans>
          </FormError>
        )}
      </FormField>
      <FormField style={{ marginBottom: spacing.lg }}>
        <FormLabel title={t('Amount')} htmlFor="pay-tracked-card-amount" />
        <InitialFocus>
          <AmountInput
            id="pay-tracked-card-amount"
            value={amount}
            zeroSign="+"
            sign="+"
            onUpdate={setAmount}
            style={{
              ...styles.mediumText,
              width: '100%',
            }}
          />
        </InitialFocus>
        {hasAmountError && (
          <FormError style={{ marginTop: spacing.sm }}>
            <Trans>Enter an amount up to reserved plus uncovered</Trans>
          </FormError>
        )}
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
            marginTop: spacing.sm,
          }}
        >
          <Button
            data-testid="pay-tracked-card-available"
            isDisabled={reserved <= 0}
            onPress={() => {
              setAmount(reserved);
              setHasAmountError(false);
            }}
          >
            <Trans>Available</Trans>
          </Button>
          <Button
            data-testid="pay-tracked-card-payoff"
            isDisabled={maxPay <= 0}
            onPress={() => {
              setAmount(maxPay);
              setHasAmountError(false);
            }}
          >
            <Trans>Pay off</Trans>
          </Button>
        </View>
      </FormField>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Button
          style={{ marginRight: spacing.md }}
          onPress={onClose}
          isDisabled={isPending}
        >
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="submit"
          variant="primary"
          isDisabled={isPending || maxPay <= 0}
        >
          <Trans>Pay</Trans>
        </Button>
      </View>
    </Form>
  );
}

export function PayTrackedCardModal({
  accountId,
  defaultAmount,
}: PayTrackedCardModalProps) {
  const { t } = useTranslation();

  return (
    <Modal name="pay-tracked-card" containerProps={{ style: { width: 400 } }}>
      {({ state }) => (
        <>
          <ModalHeader
            title={t('Pay card')}
            rightContent={<ModalCloseButton onPress={() => state.close()} />}
          />
          <SheetNameProvider
            name={monthUtils.sheetForMonth(monthUtils.currentMonth())}
          >
            <PayTrackedCardForm
              accountId={accountId}
              defaultAmount={defaultAmount}
              onClose={() => state.close()}
            />
          </SheetNameProvider>
        </>
      )}
    </Modal>
  );
}
