import { Trans } from 'react-i18next';

import { Card } from '@actual-app/components/card';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import * as monthUtils from '@actual-app/core/shared/months';
import type { AccountEntity } from '@actual-app/core/types/models';
import { AutoTextSize } from 'auto-text-size';

import { useTrackedCreditCards } from '#components/budget/CardPayments';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { CellValue } from '#components/spreadsheet/CellValue';
import { useFormat } from '#hooks/useFormat';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

import { getColumnWidth, ROW_HEIGHT } from './BudgetTable';

type CardPaymentsGroupProps = {
  month: string;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
};

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function ReservedAmount({
  accountId,
  isGroup,
  show3Columns,
}: {
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
  show3Columns: boolean;
}) {
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);
  const format = useFormat();
  const columnWidth = getColumnWidth({ show3Columns });

  return (
    <View
      style={{
        width: columnWidth,
        justifyContent: 'center',
        alignItems: 'flex-end',
      }}
    >
      {isGroup ? (
        <CellValue<'envelope-budget' | 'tracking-budget', 'card-group-reserved'>
          binding={bindings.cardGroupReserved}
          type="financial"
        >
          {({ type, value }) => (
            <PrivacyFilter>
              <AutoTextSize
                as={Text}
                minFontSizePx={6}
                maxFontSizePx={12}
                mode="oneline"
                data-testid="card-group-reserved"
                style={{
                  ...styles.tnum,
                  fontWeight: '500',
                  textAlign: 'right',
                }}
              >
                {format(value, type)}
              </AutoTextSize>
            </PrivacyFilter>
          )}
        </CellValue>
      ) : (
        accountId && (
          <CellValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>
            binding={bindings.cardReserved(accountId)}
            type="financial"
          >
            {({ type, value }) => (
              <PrivacyFilter>
                <AutoTextSize
                  as={Text}
                  minFontSizePx={6}
                  maxFontSizePx={12}
                  mode="oneline"
                  data-testid={`card-reserved-${accountId}`}
                  style={{
                    ...styles.tnum,
                    textAlign: 'right',
                  }}
                >
                  {format(value, type)}
                </AutoTextSize>
              </PrivacyFilter>
            )}
          </CellValue>
        )
      )}
    </View>
  );
}

function CardRow({
  name,
  month,
  accountId,
  isGroup,
  show3Columns,
  showBudgetedColumn,
}: {
  name: string;
  month: string;
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
}) {
  const sidebarColumnWidth = getColumnWidth({
    show3Columns,
    isSidebar: true,
  });
  const columnWidth = getColumnWidth({ show3Columns });

  return (
    <View
      style={{
        height: ROW_HEIGHT,
        borderBottomWidth: 1,
        borderColor: theme.tableBorder,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 5,
        paddingRight: 5,
        backgroundColor: monthUtils.isCurrentMonth(month)
          ? isGroup
            ? theme.budgetHeaderCurrentMonth
            : theme.budgetCurrentMonth
          : isGroup
            ? theme.budgetHeaderOtherMonth
            : theme.budgetOtherMonth,
      }}
    >
      <View
        style={{
          flex: 1,
          width: sidebarColumnWidth,
          justifyContent: 'center',
        }}
      >
        <Text
          style={{
            ...styles.smallText,
            fontWeight: isGroup ? '500' : undefined,
            textAlign: 'left',
          }}
          data-testid={isGroup ? 'card-payments-group' : undefined}
        >
          {isGroup ? <Trans>Card payments</Trans> : name}
        </Text>
      </View>
      {(show3Columns || showBudgetedColumn) && (
        <View style={{ width: columnWidth }} />
      )}
      {(show3Columns || !showBudgetedColumn) && (
        <View style={{ width: columnWidth }} />
      )}
      <ReservedAmount
        accountId={accountId}
        isGroup={isGroup}
        show3Columns={show3Columns}
      />
    </View>
  );
}

export function CardPaymentsGroup({
  month,
  show3Columns,
  showBudgetedColumn,
}: CardPaymentsGroupProps) {
  const cards = useTrackedCreditCards();
  if (cards.length === 0) {
    return null;
  }

  return (
    <Card
      data-testid="card-payments"
      style={{
        marginTop: 4,
        marginBottom: 4,
      }}
    >
      <CardRow
        name=""
        month={month}
        isGroup
        show3Columns={show3Columns}
        showBudgetedColumn={showBudgetedColumn}
      />
      {cards.map(card => (
        <CardRow
          key={card.id}
          name={card.name}
          month={month}
          accountId={card.id}
          show3Columns={show3Columns}
          showBudgetedColumn={showBudgetedColumn}
        />
      ))}
    </Card>
  );
}
