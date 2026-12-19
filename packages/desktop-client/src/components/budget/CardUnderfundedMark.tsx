import { useEffect, useState } from 'react';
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
import { q } from '@actual-app/core/shared/query';
import type { CardAccountMetaEntity } from '@actual-app/core/types/models';
import type { TFunction } from 'i18next';

import { PrivacyFilter } from '#components/PrivacyFilter';
import { useFormat } from '#hooks/useFormat';
import type { UseFormatResult } from '#hooks/useFormat';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { liveQuery } from '#queries/liveQuery';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

const MARK_SIZE = 13;

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function useCardMinimumPayment(accountId: string): number | null {
  const [minimumPayment, setMinimumPayment] = useState<number | null>(null);

  useEffect(() => {
    const metaQuery = q('card_account_meta')
      .filter({ id: accountId, tombstone: false })
      .select('*');
    const metaLive = liveQuery<CardAccountMetaEntity>(metaQuery, {
      onData: data => {
        setMinimumPayment(data[0]?.minimum_payment ?? null);
      },
    });
    return () => {
      metaLive.unsubscribe();
    };
  }, [accountId]);

  return minimumPayment;
}

function getUnderfundedLabel({
  isUncovered,
  isShort,
  uncoveredAmount,
  shortfallAmount,
  format,
  t,
}: {
  isUncovered: boolean;
  isShort: boolean;
  uncoveredAmount: number;
  shortfallAmount: number;
  format: UseFormatResult;
  t: TFunction;
}) {
  if (isUncovered && isShort) {
    return t('Uncovered {{uncovered}} and Short {{short}}', {
      uncovered: format(uncoveredAmount, 'financial'),
      short: format(shortfallAmount, 'financial'),
    });
  }
  if (isUncovered) {
    return t('Uncovered {{amount}}', {
      amount: format(uncoveredAmount, 'financial'),
    });
  }
  return t('Short {{amount}}', {
    amount: format(shortfallAmount, 'financial'),
  });
}

function UnderfundedAmount({ amount }: { amount: number }) {
  const format = useFormat();

  return (
    <PrivacyFilter>
      <Text style={styles.tnum}>{format(amount, 'financial')}</Text>
    </PrivacyFilter>
  );
}

function UnderfundedHoverContent({
  isUncovered,
  isShort,
  uncoveredAmount,
  shortfallAmount,
}: {
  isUncovered: boolean;
  isShort: boolean;
  uncoveredAmount: number;
  shortfallAmount: number;
}) {
  if (isUncovered && isShort) {
    return (
      <Text>
        <Trans>Uncovered</Trans> <UnderfundedAmount amount={uncoveredAmount} />{' '}
        <Trans>and Short</Trans> <UnderfundedAmount amount={shortfallAmount} />
      </Text>
    );
  }

  if (isUncovered) {
    return (
      <Text>
        <Trans>Uncovered</Trans> <UnderfundedAmount amount={uncoveredAmount} />
      </Text>
    );
  }

  return (
    <Text>
      <Trans>Short</Trans> <UnderfundedAmount amount={shortfallAmount} />
    </Text>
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
  const paymentAvailable =
    useSheetValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>(
      bindings.cardReserved(accountId),
    ) ?? 0;
  const minimumPayment = useCardMinimumPayment(accountId);
  const status = computeCardUnderfunded({
    uncovered,
    paymentAvailable,
    minimumPayment,
  });

  if (!isCardUnderfunded(status)) {
    return null;
  }

  const label = getUnderfundedLabel({
    ...status,
    format,
    t,
  });

  return (
    <Tooltip
      content={<UnderfundedHoverContent {...status} />}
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
