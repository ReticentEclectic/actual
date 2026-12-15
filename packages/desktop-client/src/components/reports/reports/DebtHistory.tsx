import { useEffect, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { Button } from '@actual-app/components/button';
import { useResponsive } from '@actual-app/components/hooks/useResponsive';
import { Paragraph } from '@actual-app/components/paragraph';
import { styles } from '@actual-app/components/styles';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import type {
  DebtHistoryWidget,
  TimeFrame,
} from '@actual-app/core/types/models';
import * as d from 'date-fns';

import { EditablePageHeaderTitle } from '#components/EditablePageHeaderTitle';
import { FinancialText } from '#components/FinancialText';
import { MobileBackButton } from '#components/mobile/MobileBackButton';
import { MobilePageHeader, Page, PageHeader } from '#components/Page';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { Change } from '#components/reports/Change';
import { DebtHistoryGraph } from '#components/reports/graphs/DebtHistoryGraph';
import { Header } from '#components/reports/Header';
import { LoadingIndicator } from '#components/reports/LoadingIndicator';
import { calculateTimeRange } from '#components/reports/reportRanges';
import { createDebtHistorySpreadsheet } from '#components/reports/spreadsheets/debt-history-spreadsheet';
import { useReport } from '#components/reports/useReport';
import { fromDateRepr } from '#components/reports/util';
import { useDashboardWidget } from '#hooks/useDashboardWidget';
import { useFormat } from '#hooks/useFormat';
import { useLocale } from '#hooks/useLocale';
import { useNavigate } from '#hooks/useNavigate';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { addNotification } from '#notifications/notificationsSlice';
import { useDispatch } from '#redux';
import { useUpdateDashboardWidgetMutation } from '#reports/mutations';

export function DebtHistory() {
  const params = useParams();
  const { data: widget, isLoading } = useDashboardWidget<DebtHistoryWidget>({
    id: params.id,
    type: 'debt-history-card',
  });

  if (isLoading) {
    return <LoadingIndicator />;
  }

  return <DebtHistoryInner widget={widget} />;
}

type DebtHistoryInnerProps = {
  widget?: DebtHistoryWidget;
};

function DebtHistoryInner({ widget }: DebtHistoryInnerProps) {
  const locale = useLocale();
  const dispatch = useDispatch();
  const { t } = useTranslation();
  const format = useFormat();
  const { isNarrowWidth } = useResponsive();
  const navigate = useNavigate();
  const updateDashboardWidgetMutation = useUpdateDashboardWidgetMutation();

  const [allMonths, setAllMonths] = useState<Array<{
    name: string;
    pretty: string;
  }> | null>(null);

  const [start, setStart] = useState(monthUtils.currentMonth());
  const [end, setEnd] = useState(monthUtils.currentMonth());
  const [mode, setMode] = useState<TimeFrame['mode']>('sliding-window');

  const [latestTransaction, setLatestTransaction] = useState('');
  const [earliestTransaction, setEarliestTransaction] = useState('');

  const [_firstDayOfWeekIdx] = useSyncedPref('firstDayOfWeekIdx');
  const firstDayOfWeekIdx = _firstDayOfWeekIdx || '0';

  const title = widget?.meta?.name || t('Debt history');

  const reportParams = useMemo(
    () =>
      createDebtHistorySpreadsheet({
        start,
        end,
        accountIds: widget?.meta?.accountIds,
        locale,
      }),
    [start, end, widget?.meta?.accountIds, locale],
  );
  const data = useReport('debt_history', reportParams);

  useEffect(() => {
    async function run() {
      const earliestTrans = await send('get-earliest-transaction');
      setEarliestTransaction(
        earliestTrans ? earliestTrans.date : monthUtils.currentDay(),
      );

      const latestTrans = await send('get-latest-transaction');
      setLatestTransaction(
        latestTrans ? latestTrans.date : monthUtils.currentDay(),
      );

      const currentMonth = monthUtils.currentMonth();
      let earliestMonth = earliestTrans
        ? monthUtils.monthFromDate(d.parseISO(fromDateRepr(earliestTrans.date)))
        : currentMonth;
      const latestTransactionMonth = latestTrans
        ? monthUtils.monthFromDate(d.parseISO(fromDateRepr(latestTrans.date)))
        : currentMonth;

      const latestMonth =
        latestTransactionMonth > currentMonth
          ? latestTransactionMonth
          : currentMonth;

      const yearAgo = monthUtils.subMonths(latestMonth, 12);
      if (earliestMonth > yearAgo) {
        earliestMonth = yearAgo;
      }

      const months = monthUtils
        .rangeInclusive(earliestMonth, latestMonth)
        .map(month => ({
          name: month,
          pretty: monthUtils.format(month, 'MMMM yyyy', locale),
        }))
        .reverse();

      setAllMonths(months);
    }
    void run();
  }, [locale]);

  useEffect(() => {
    if (latestTransaction) {
      const [initialStart, initialEnd, initialMode] = calculateTimeRange(
        widget?.meta?.timeFrame,
        undefined,
        latestTransaction,
      );
      setStart(
        monthUtils.isValidYearMonth(initialStart)
          ? initialStart
          : monthUtils.monthFromDate(initialStart),
      );
      setEnd(
        monthUtils.isValidYearMonth(initialEnd)
          ? initialEnd
          : monthUtils.monthFromDate(initialEnd),
      );
      setMode(initialMode);
    }
  }, [latestTransaction, widget?.meta?.timeFrame]);

  function onChangeDates(
    newStart: string,
    newEnd: string,
    newMode: TimeFrame['mode'],
  ) {
    setStart(
      monthUtils.isValidYearMonth(newStart)
        ? newStart
        : monthUtils.monthFromDate(newStart),
    );
    setEnd(
      monthUtils.isValidYearMonth(newEnd)
        ? newEnd
        : monthUtils.monthFromDate(newEnd),
    );
    setMode(newMode);
  }

  async function onSaveWidget() {
    if (!widget) {
      throw new Error('No widget that could be saved.');
    }

    await updateDashboardWidgetMutation.mutateAsync({
      widget: {
        id: widget.id,
        meta: {
          ...(widget.meta ?? {}),
          timeFrame: {
            start,
            end,
            mode,
          },
        },
      },
    });
    dispatch(
      addNotification({
        notification: {
          type: 'message',
          message: t('Dashboard widget successfully saved.'),
        },
      }),
    );
  }

  async function onSaveName(name: string) {
    if (!widget) {
      return;
    }

    await updateDashboardWidgetMutation.mutateAsync({
      widget: {
        id: widget.id,
        meta: {
          ...(widget.meta ?? {}),
          name: name || t('Debt history'),
        },
      },
    });
  }

  if (!allMonths) {
    return <LoadingIndicator />;
  }

  return (
    <Page
      header={
        isNarrowWidth ? (
          <MobilePageHeader
            title={title}
            leftContent={
              <MobileBackButton onPress={() => navigate('/reports')} />
            }
          />
        ) : (
          <PageHeader
            title={
              widget ? (
                <EditablePageHeaderTitle title={title} onSave={onSaveName} />
              ) : (
                title
              )
            }
          />
        )
      }
      padding={0}
    >
      <Header
        start={start}
        end={end}
        mode={mode}
        allMonths={allMonths}
        earliestTransaction={earliestTransaction}
        latestTransaction={latestTransaction}
        firstDayOfWeekIdx={firstDayOfWeekIdx}
        onChangeDates={onChangeDates}
      >
        {widget && (
          <Button variant="primary" onPress={() => void onSaveWidget()}>
            <Trans>Save</Trans>
          </Button>
        )}
      </Header>

      <View
        style={{
          backgroundColor: theme.tableBackground,
          padding: 20,
          paddingTop: 0,
          flex: 1,
        }}
      >
        <View style={{ flexDirection: 'row', marginTop: 10, marginBottom: 10 }}>
          <View style={{ flex: 1 }}>
            <Paragraph style={{ ...styles.mediumText, margin: 0 }}>
              <Trans>
                Total unfunded debt across debt-tracking accounts over time.
                Spend stays in its original categories — this chart only shows
                the debt balance snapshots.
              </Trans>
            </Paragraph>
          </View>
          {data && (
            <View style={{ textAlign: 'right', marginLeft: 20 }}>
              <PrivacyFilter>
                <View
                  style={{
                    ...styles.veryLargeText,
                    fontWeight: 500,
                    marginBottom: 5,
                  }}
                >
                  <FinancialText>
                    {format(data.currentDebt, 'financial')}
                  </FinancialText>
                </View>
                <Change amount={data.change} />
              </PrivacyFilter>
            </View>
          )}
        </View>

        {data ? (
          <DebtHistoryGraph data={data.graphData} style={{ flex: 1 }} />
        ) : (
          <LoadingIndicator />
        )}
      </View>
    </Page>
  );
}
