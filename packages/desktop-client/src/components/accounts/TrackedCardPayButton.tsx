import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { isCreditCardTrackingEnabled } from '@actual-app/core/shared/account-tracking';
import * as monthUtils from '@actual-app/core/shared/months';
import type { AccountEntity } from '@actual-app/core/types/models';

import { CellValue, CellValueText } from '#components/spreadsheet/CellValue';
import { SheetNameProvider } from '#hooks/useSheetName';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { pushModal } from '#modals/modalsSlice';
import { useDispatch } from '#redux';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function TrackedCardPayButtonInner({ account }: { account: AccountEntity }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);

  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 10,
        paddingTop: 4,
      }}
    >
      <Text
        style={{
          borderRadius: 4,
          padding: '4px 6px',
          color: theme.pillText,
          backgroundColor: theme.pillBackground,
        }}
      >
        <Trans>Reserved to pay</Trans>{' '}
        <CellValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>
          binding={bindings.cardReserved(account.id)}
          type="financial"
        >
          {props => (
            <CellValueText
              {...props}
              data-testid={`card-reserved-to-pay-${account.id}`}
              style={{ fontWeight: 600 }}
            />
          )}
        </CellValue>
      </Text>
      <Text
        style={{
          borderRadius: 4,
          padding: '4px 6px',
          color: theme.pillText,
          backgroundColor: theme.pillBackground,
        }}
      >
        <Trans>Unfunded debt</Trans>{' '}
        <CellValue<'envelope-budget' | 'tracking-budget', 'card-debt'>
          binding={bindings.cardDebt(account.id)}
          type="financial"
        >
          {props => (
            <CellValueText
              {...props}
              data-testid={`card-unfunded-debt-${account.id}`}
              style={{
                fontWeight: 600,
                color:
                  typeof props.value === 'number' && props.value > 0
                    ? theme.errorText
                    : undefined,
              }}
            />
          )}
        </CellValue>
      </Text>
      <Button
        variant="primary"
        data-testid="pay-tracked-card"
        aria-label={t('Pay reserved card amount')}
        onPress={() =>
          dispatch(
            pushModal({
              modal: {
                name: 'pay-tracked-card',
                options: { accountId: account.id },
              },
            }),
          )
        }
      >
        <Trans>Pay</Trans>
      </Button>
    </View>
  );
}

export function TrackedCardPayButton({ account }: { account: AccountEntity }) {
  if (!isCreditCardTrackingEnabled(account) || account.closed) {
    return null;
  }

  return (
    <SheetNameProvider
      name={monthUtils.sheetForMonth(monthUtils.currentMonth())}
    >
      <TrackedCardPayButtonInner account={account} />
    </SheetNameProvider>
  );
}
