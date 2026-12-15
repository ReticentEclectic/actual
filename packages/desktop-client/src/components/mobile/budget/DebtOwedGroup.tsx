import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Card } from '@actual-app/components/card';
import { SvgExpandArrow } from '@actual-app/components/icons/v0';
import { SvgCheveronRight } from '@actual-app/components/icons/v1';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { AutoTextSize } from 'auto-text-size';

import {
  buildDebtOwedGroup,
  DEBT_OWED_GROUP_ID,
  makeAmountGrey,
} from '#components/budget/util';
import type { DebtOwedLeaf } from '#components/budget/util';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { CellValue } from '#components/spreadsheet/CellValue';
import { useAccounts } from '#hooks/useAccounts';
import { useFormat } from '#hooks/useFormat';
import { useLocalPref } from '#hooks/useLocalPref';
import { useNavigate } from '#hooks/useNavigate';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { useUndo } from '#hooks/useUndo';
import { pushModal } from '#modals/modalsSlice';
import { useDispatch } from '#redux';
import type { Binding } from '#spreadsheet';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

import { getColumnWidth, PILL_STYLE, ROW_HEIGHT } from './BudgetTable';

type DebtOwedGroupProps = {
  month: string;
  onBudgetAction: (month: string, action: string, args: unknown) => void;
  showBudgetedColumn: boolean;
  show3Columns: boolean;
  isCollapsed: (id: string) => boolean;
  onToggleCollapse: (id: string) => void;
};

type BudgetSheet = 'envelope-budget' | 'tracking-budget';
type DebtAmountField =
  | 'debt-budget'
  | 'debt-sum-amount'
  | 'debt-leftover'
  | 'debt-group-budget'
  | 'debt-group-sum-amount'
  | 'debt-group-leftover';

function DebtAmount({
  binding,
  columnWidth,
}: {
  binding: Binding<BudgetSheet, DebtAmountField>;
  columnWidth: string;
}) {
  const format = useFormat();

  return (
    <CellValue<BudgetSheet, DebtAmountField> binding={binding} type="financial">
      {({ value }) => (
        <View
          style={{
            width: columnWidth,
            justifyContent: 'center',
            alignItems: 'flex-end',
            ...makeAmountGrey(value),
          }}
        >
          <PrivacyFilter>
            <AutoTextSize
              key={value}
              as={Text}
              minFontSizePx={6}
              maxFontSizePx={12}
              mode="oneline"
              style={{
                maxWidth: columnWidth,
                textAlign: 'right',
                fontSize: 12,
                ...styles.tnum,
              }}
            >
              {format(value || 0, 'financial')}
            </AutoTextSize>
          </PrivacyFilter>
        </View>
      )}
    </CellValue>
  );
}

function DebtBudgetButton({
  leaf,
  month,
  onBudgetAction,
  show3Columns,
  showBudgetedColumn,
}: {
  leaf: DebtOwedLeaf;
  month: string;
  onBudgetAction: (month: string, action: string, args: unknown) => void;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
}) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const format = useFormat();
  const { showUndoNotification } = useUndo();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const columnWidth = getColumnWidth({ show3Columns, isSidebar: false });

  const budgeted: Binding<BudgetSheet, 'debt-budget'> =
    budgetType === 'tracking'
      ? trackingBudget.debtBudgeted(leaf.id)
      : envelopeBudget.debtBudgeted(leaf.id);

  const onOpenMenu = useCallback(() => {
    dispatch(
      pushModal({
        modal: {
          name: 'debt-budget-menu',
          options: {
            accountId: leaf.id,
            accountName: leaf.name,
            month,
            onUpdateBudget: (amount: number) => {
              onBudgetAction(month, 'debt-budget-amount', {
                account: leaf.id,
                amount,
              });
              showUndoNotification({
                message: t(
                  '{{accountName}} debt payment budget updated to {{amount}}.',
                  {
                    accountName: leaf.name,
                    amount: format(amount, 'financial'),
                  },
                ),
              });
            },
          },
        },
      }),
    );
  }, [
    dispatch,
    format,
    leaf.id,
    leaf.name,
    month,
    onBudgetAction,
    showUndoNotification,
    t,
  ]);

  return (
    <View
      style={{
        ...(!show3Columns && !showBudgetedColumn && { display: 'none' }),
        width: columnWidth,
        justifyContent: 'center',
        alignItems: 'flex-end',
      }}
    >
      <CellValue<BudgetSheet, 'debt-budget'>
        binding={budgeted}
        type="financial"
      >
        {({ value }) => (
          <Button
            variant="bare"
            style={{
              ...PILL_STYLE,
              maxWidth: columnWidth,
              ...makeAmountGrey(value),
            }}
            onPress={onOpenMenu}
            aria-label={t('Edit debt payment budget for {{accountName}}', {
              accountName: leaf.name,
            })}
          >
            <PrivacyFilter>
              <AutoTextSize
                key={value}
                as={Text}
                minFontSizePx={6}
                maxFontSizePx={12}
                mode="oneline"
                style={{
                  maxWidth: columnWidth,
                  textAlign: 'right',
                  fontSize: 12,
                  ...styles.tnum,
                }}
              >
                {format(value || 0, 'financial')}
              </AutoTextSize>
            </PrivacyFilter>
          </Button>
        )}
      </CellValue>
    </View>
  );
}

function DebtOwedLeafRow({
  leaf,
  month,
  onBudgetAction,
  show3Columns,
  showBudgetedColumn,
}: {
  leaf: DebtOwedLeaf;
  month: string;
  onBudgetAction: (month: string, action: string, args: unknown) => void;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
}) {
  const navigate = useNavigate();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const sidebarColumnWidth = getColumnWidth({
    show3Columns,
    isSidebar: true,
  });
  const columnWidth = getColumnWidth({ show3Columns, isSidebar: false });

  const spent: Binding<BudgetSheet, 'debt-sum-amount'> =
    budgetType === 'tracking'
      ? trackingBudget.debtSumAmount(leaf.id)
      : envelopeBudget.debtSumAmount(leaf.id);
  const balance: Binding<BudgetSheet, 'debt-leftover'> =
    budgetType === 'tracking'
      ? trackingBudget.debtBalance(leaf.id)
      : envelopeBudget.debtBalance(leaf.id);

  return (
    <View
      style={{
        height: ROW_HEIGHT,
        borderTopWidth: 1,
        borderColor: theme.tableBorder,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 8,
        paddingRight: 8,
        backgroundColor: theme.tableBackground,
      }}
      data-testid={`debt-owed-${leaf.id}`}
    >
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <Button
          variant="bare"
          style={{ maxWidth: sidebarColumnWidth }}
          onPress={() => navigate(`/accounts/${leaf.id}`)}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
            }}
          >
            <Text
              style={{
                ...styles.lineClamp(2),
                width: sidebarColumnWidth,
                textAlign: 'left',
                ...styles.smallText,
              }}
            >
              {leaf.name}
            </Text>
            <SvgCheveronRight
              style={{ flexShrink: 0, color: theme.tableTextSubdued }}
              width={14}
              height={14}
            />
          </View>
        </Button>
      </View>
      <DebtBudgetButton
        leaf={leaf}
        month={month}
        onBudgetAction={onBudgetAction}
        show3Columns={show3Columns}
        showBudgetedColumn={showBudgetedColumn}
      />
      <View
        style={{
          ...(!show3Columns && showBudgetedColumn && { display: 'none' }),
          width: columnWidth,
          justifyContent: 'center',
          alignItems: 'flex-end',
        }}
      >
        <DebtAmount binding={spent} columnWidth={columnWidth} />
      </View>
      <View
        style={{
          width: columnWidth,
          justifyContent: 'center',
          alignItems: 'flex-end',
        }}
      >
        <DebtAmount binding={balance} columnWidth={columnWidth} />
      </View>
    </View>
  );
}

export function DebtOwedGroup({
  month,
  onBudgetAction,
  showBudgetedColumn,
  show3Columns,
  isCollapsed,
  onToggleCollapse,
}: DebtOwedGroupProps) {
  const { t } = useTranslation();
  const { data: accounts = [] } = useAccounts();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const [showLegacyDebtOwed = false] = useLocalPref(
    'budget.showLegacyDebtOwed',
  );
  const group = showLegacyDebtOwed ? buildDebtOwedGroup(accounts) : null;

  const sidebarColumnWidth = getColumnWidth({
    show3Columns,
    isSidebar: true,
  });
  const columnWidth = getColumnWidth({ show3Columns, isSidebar: false });

  if (!group) {
    return null;
  }

  const collapsed = isCollapsed(DEBT_OWED_GROUP_ID);
  const groupBudgeted: Binding<BudgetSheet, 'debt-group-budget'> =
    budgetType === 'tracking'
      ? trackingBudget.debtGroupBudgeted
      : envelopeBudget.debtGroupBudgeted;
  const groupSpent: Binding<BudgetSheet, 'debt-group-sum-amount'> =
    budgetType === 'tracking'
      ? trackingBudget.debtGroupSumAmount
      : envelopeBudget.debtGroupSumAmount;
  const groupBalance: Binding<BudgetSheet, 'debt-group-leftover'> =
    budgetType === 'tracking'
      ? trackingBudget.debtGroupBalance
      : envelopeBudget.debtGroupBalance;

  return (
    <Card
      style={{ marginTop: 4, marginBottom: 4 }}
      data-testid="debt-owed-group"
    >
      <View
        style={{
          height: ROW_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 8,
          paddingRight: 8,
          backgroundColor: theme.tableRowHeaderBackground,
        }}
      >
        <Button
          variant="bare"
          aria-label={
            collapsed
              ? t('Expand {{group}} group', { group: group.name })
              : t('Collapse {{group}} group', { group: group.name })
          }
          onPress={() => onToggleCollapse(DEBT_OWED_GROUP_ID)}
          style={{ padding: 3, marginRight: 2 }}
        >
          <SvgExpandArrow
            width={8}
            height={8}
            style={{
              transition: 'transform .1s',
              transform: collapsed ? 'rotate(-90deg)' : '',
            }}
          />
        </Button>
        <Text
          style={{
            fontWeight: 600,
            ...styles.smallText,
            width: sidebarColumnWidth,
          }}
        >
          {group.name}
        </Text>
        <View style={{ flex: 1 }} />
        <View
          style={{
            ...(!show3Columns && !showBudgetedColumn && { display: 'none' }),
            width: columnWidth,
            alignItems: 'flex-end',
          }}
        >
          <DebtAmount binding={groupBudgeted} columnWidth={columnWidth} />
        </View>
        <View
          style={{
            ...(!show3Columns && showBudgetedColumn && { display: 'none' }),
            width: columnWidth,
            alignItems: 'flex-end',
          }}
        >
          <DebtAmount binding={groupSpent} columnWidth={columnWidth} />
        </View>
        <View style={{ width: columnWidth, alignItems: 'flex-end' }}>
          <DebtAmount binding={groupBalance} columnWidth={columnWidth} />
        </View>
      </View>

      {!collapsed &&
        group.categories.map(leaf => (
          <DebtOwedLeafRow
            key={leaf.id}
            leaf={leaf}
            month={month}
            onBudgetAction={onBudgetAction}
            show3Columns={show3Columns}
            showBudgetedColumn={showBudgetedColumn}
          />
        ))}
    </Card>
  );
}
