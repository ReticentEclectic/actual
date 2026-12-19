import { Trans, useTranslation } from 'react-i18next';

import { SvgAlertTriangle } from '@actual-app/components/icons/v2';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { Tooltip } from '@actual-app/components/tooltip';
import { View } from '@actual-app/components/view';
import {
  computeCardUnderfunded,
  isCardUnderfunded,
} from '@actual-app/core/shared/card-underfunded';

import { PrivacyFilter } from '#components/PrivacyFilter';
import { useFormat } from '#hooks/useFormat';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

const MARK_SIZE = 13;

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function UnderfundedAmount({ amount }: { amount: number }) {
  const format = useFormat();

  return (
    <PrivacyFilter>
      <Text style={styles.tnum}>{format(amount, 'financial')}</Text>
    </PrivacyFilter>
  );
}

export function CardUnderfundedMark({ accountId }: { accountId: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);
  const uncovered =
    useSheetValue<'envelope-budget' | 'tracking-budget', 'card-debt'>(
      bindings.cardDebt(accountId),
    ) ?? 0;
  const status = computeCardUnderfunded({ uncovered });

  if (!isCardUnderfunded(status)) {
    return null;
  }

  const label = t(
    'Uncovered {{amount}}. Amount owed that Payment Available does not cover.',
    {
      amount: format(status.uncoveredAmount, 'financial'),
    },
  );

  return (
    <Tooltip
      content={
        <Text>
          <Trans>Uncovered</Trans>{' '}
          <UnderfundedAmount amount={status.uncoveredAmount} />
          {'. '}
          <Trans>
            Amount owed that Payment Available does not cover. Credits and
            income already in the balance count.
          </Trans>
        </Text>
      }
      placement="bottom start"
      style={{ ...styles.tooltip, lineHeight: 1.5, padding: '6px 10px' }}
    >
      <View
        role="img"
        aria-label={label}
        data-testid={`card-underfunded-${accountId}`}
        style={{ flexShrink: 0, color: theme.warningText }}
      >
        <SvgAlertTriangle
          width={MARK_SIZE}
          height={MARK_SIZE}
          aria-hidden
          style={{ display: 'block' }}
        />
      </View>
    </Tooltip>
  );
}
