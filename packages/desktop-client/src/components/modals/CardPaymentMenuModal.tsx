import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { spacing } from '@actual-app/components/tokens';
import { View } from '@actual-app/components/view';
import * as monthUtils from '@actual-app/core/shared/months';
import { amountToInteger, integerToAmount } from '@actual-app/core/shared/util';

import { MobileSheet } from '#components/mobile/MobileSheet';
import { AmountInput } from '#components/mobile/transactions/AmountInput';
import { CALCULATOR_KEYBOARD_HEIGHT } from '#components/mobile/transactions/CalculatorKeyboard';
import { useFeatureFlag } from '#hooks/useFeatureFlag';
import { useLocale } from '#hooks/useLocale';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import type { Modal as ModalType } from '#modals/modalsSlice';
import type { Binding } from '#spreadsheet';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

type BudgetSheet = 'envelope-budget' | 'tracking-budget';

type CardPaymentMenuModalProps = Extract<
  ModalType,
  { name: 'card-payment-menu' }
>['options'];

export function CardPaymentMenuModal({
  accountId,
  accountName,
  month,
  onUpdateBudget,
}: CardPaymentMenuModalProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const isMobileCalculatorEnabled = useFeatureFlag('mobileCalculator');
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);

  const binding: Binding<
    'envelope-budget' | 'tracking-budget',
    'card-planned'
  > =
    budgetType === 'tracking'
      ? trackingBudget.cardPlanned(accountId)
      : envelopeBudget.cardPlanned(accountId);
  const budgeted = useSheetValue<BudgetSheet, 'card-planned'>(binding) ?? 0;

  return (
    <MobileSheet
      name="card-payment-menu"
      title={accountName}
      wrapperStyle={{
        paddingBottom: isCalculatorOpen ? CALCULATOR_KEYBOARD_HEIGHT : 0,
      }}
    >
      {({ close }) => (
        <View
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            padding: `${spacing.xs}px ${spacing.md}px ${spacing.md}px`,
          }}
        >
          <Text
            style={{
              ...styles.smallText,
              color: theme.pageTextLight,
              marginBottom: spacing.xxs,
            }}
          >
            <Trans>Planned</Trans>
          </Text>
          <AmountInput
            value={integerToAmount(budgeted)}
            onEnter={close}
            discardOnBlur
            onChange={amount => onUpdateBudget(amountToInteger(amount))}
            onFocus={() => setIsCalculatorOpen(isMobileCalculatorEnabled)}
            onBlur={() => setIsCalculatorOpen(false)}
            data-testid="card-payment-amount"
            variant="large"
            aria-label={t('Planned amount for {{accountName}}', {
              accountName,
            })}
          />
          <Text
            style={{
              ...styles.smallText,
              color: theme.pageTextSubdued,
              marginTop: spacing.sm,
              textAlign: 'center',
            }}
          >
            {t(
              'Assign extra principal for {{month}} into payment Available. Funded card spend is already reserved — do not re-assign it here. Pay the card from the account view.',
              {
                month: monthUtils.format(month, "MMMM ''yy", locale),
              },
            )}
          </Text>
        </View>
      )}
    </MobileSheet>
  );
}
