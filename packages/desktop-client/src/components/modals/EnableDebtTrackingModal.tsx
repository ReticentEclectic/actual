import { useState } from 'react';
import type { FormEvent } from 'react';
import { Form } from 'react-aria-components';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { FormError } from '@actual-app/components/form-error';
import { useResponsive } from '@actual-app/components/hooks/useResponsive';
import { InitialFocus } from '@actual-app/components/initial-focus';
import { Paragraph } from '@actual-app/components/paragraph';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { spacing } from '@actual-app/components/tokens';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import { integerToCurrency } from '@actual-app/core/shared/util';
import type { TransObjectLiteral } from '@actual-app/core/types/util';
import { useQueryClient } from '@tanstack/react-query';

import { accountQueries } from '#accounts';
import { CategoryAutocomplete } from '#components/autocomplete/CategoryAutocomplete';
import { Modal, ModalCloseButton, ModalHeader } from '#components/common/Modal';
import { MobileSheet } from '#components/mobile/MobileSheet';
import { MobileSheetActions } from '#components/mobile/MobileSheetActions';
import { MobileSheetCategoryPicker } from '#components/mobile/MobileSheetCategoryPicker';
import { MobileSheetRow } from '#components/mobile/MobileSheetRow';
import { MobileSheetSection } from '#components/mobile/MobileSheetSection';
import { AmountInput } from '#components/util/AmountInput';
import { useCategories } from '#hooks/useCategories';
import type { Modal as ModalType } from '#modals/modalsSlice';

type EnableDebtTrackingModalProps = Extract<
  ModalType,
  { name: 'enable-debt-tracking' }
>['options'];

type WizardMode = 'choose' | 'case-a' | 'case-b' | 'manual' | 'result';

export function EnableDebtTrackingModal({
  accountId,
  accountName,
}: EnableDebtTrackingModalProps) {
  const { t } = useTranslation();
  const { isNarrowWidth } = useResponsive();
  const queryClient = useQueryClient();
  const {
    data: { list: categories = [], grouped: categoryGroups = [] } = {
      list: [],
      grouped: [],
    },
  } = useCategories();

  const [step, setStep] = useState<WizardMode>('choose');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [manualAmount, setManualAmount] = useState(0);
  const [resultSummary, setResultSummary] = useState<string | null>(null);
  const [pendingUnexplained, setPendingUnexplained] = useState(false);

  const category = categories.find(c => c.id === categoryId);

  const invalidateAccounts = async () => {
    await queryClient.invalidateQueries({
      queryKey: accountQueries.lists(),
    });
  };

  const runCaseA = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await send('debt/enable-from-history', { accountId });
      await invalidateAccounts();

      if (result.unexplainedBalance > 0) {
        setManualAmount(result.unexplainedBalance);
        setPendingUnexplained(true);
        setResultSummary(
          t(
            'Replayed history to {{tracked}}. {{unexplained}} of the owed balance was not explained by spend history (often an opening balance). Seed that amount next, or skip.',
            {
              tracked: integerToCurrency(result.trackedDebt),
              unexplained: integerToCurrency(result.unexplainedBalance),
            },
          ),
        );
        setStep('manual');
        return;
      }

      setPendingUnexplained(false);
      setResultSummary(
        t('Debt tracking enabled. Unfunded debt is {{tracked}}.', {
          tracked: integerToCurrency(result.trackedDebt),
        }),
      );
      setStep('result');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : t('Could not enable debt tracking.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const runCaseB = async () => {
    if (!categoryId) {
      setError(t('Choose a debt category to seed from.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await send('debt/enable-from-category', {
        accountId,
        categoryId,
      });
      await invalidateAccounts();
      setPendingUnexplained(false);
      setResultSummary(
        t(
          'Debt tracking enabled from {{category}}. Unfunded debt is {{tracked}}. You can hide the old debt category when you are ready.',
          {
            category: category?.name ?? categoryId,
            tracked: integerToCurrency(result.trackedDebt),
          },
        ),
      );
      setStep('result');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : t('Could not enable debt tracking.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const runManualSeed = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await send('debt/seed-from-opening-balance', {
        accountId,
        amount: manualAmount,
      });
      await invalidateAccounts();
      setPendingUnexplained(false);
      setResultSummary(
        t('Debt tracking enabled. Unfunded debt is {{tracked}}.', {
          tracked: integerToCurrency(result.trackedDebt),
        }),
      );
      setStep('result');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : t('Could not seed unfunded debt.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const chooseBody = (
    <View style={{ gap: spacing.md }}>
      <Paragraph style={{ margin: 0 }}>
        <Trans>
          Enable debt tracking for{' '}
          <strong>{{ accountName } as TransObjectLiteral}</strong>. Spend stays
          on its categories. Funded card spend fills Payment Available on the
          account; unfunded spend becomes Unfunded debt (and does not hit next
          month's To Budget twice).
        </Trans>
      </Paragraph>
      <Paragraph style={{ margin: 0, color: theme.pageTextLight }}>
        <Trans>
          Assign Planned / extra principal under Card payments on the budget.
          Pay from the account (Pay Available). Optional: turn on Rollover for a
          category to keep overspend in that category next month.
        </Trans>
      </Paragraph>
      <View style={{ gap: spacing.sm }}>
        <Button
          variant="primary"
          isDisabled={busy}
          onPress={() => setStep('case-a')}
        >
          <Trans>Replay history (recommended)</Trans>
        </Button>
        <Button
          variant="normal"
          isDisabled={busy}
          onPress={() => setStep('case-b')}
        >
          <Trans>Seed from a debt category</Trans>
        </Button>
        <Button
          variant="bare"
          isDisabled={busy}
          onPress={() => {
            setPendingUnexplained(false);
            setResultSummary(null);
            setStep('manual');
          }}
        >
          <Trans>Enter starting debt manually</Trans>
        </Button>
      </View>
    </View>
  );

  const caseABody = (
    <View style={{ gap: spacing.md }}>
      <Paragraph style={{ margin: 0 }}>
        <Trans>
          Actual will walk this account's history, treat inbound transfers as
          debt payments, and set unfunded debt from unfunded spend. Mixed
          checking + card spend in one category is best-effort.
        </Trans>
      </Paragraph>
      {error && <FormError>{error}</FormError>}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          variant="normal"
          isDisabled={busy}
          onPress={() => setStep('choose')}
        >
          <Trans>Back</Trans>
        </Button>
        <Button
          variant="primary"
          isDisabled={busy}
          onPress={() => {
            void runCaseA();
          }}
        >
          <Trans>Enable from history</Trans>
        </Button>
      </View>
    </View>
  );

  const caseBDesktopBody = (
    <View style={{ gap: spacing.md }}>
      <Paragraph style={{ margin: 0 }}>
        <Trans>
          Pick the category you used for carrying debt. Its negative balance
          seeds unfunded debt; transaction categories are not changed.
        </Trans>
      </Paragraph>
      <CategoryAutocomplete
        categoryGroups={categoryGroups}
        value={categoryId}
        inputProps={{ placeholder: t('Choose category') }}
        onSelect={id => {
          setCategoryId(id ?? '');
          setError(null);
        }}
      />
      {error && <FormError>{error}</FormError>}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          variant="normal"
          isDisabled={busy}
          onPress={() => setStep('choose')}
        >
          <Trans>Back</Trans>
        </Button>
        <Button
          variant="primary"
          isDisabled={busy}
          onPress={() => {
            void runCaseB();
          }}
        >
          <Trans>Seed from category</Trans>
        </Button>
      </View>
    </View>
  );

  const manualBody = (
    <View style={{ gap: spacing.md }}>
      {resultSummary && pendingUnexplained && (
        <Paragraph style={{ margin: 0, color: theme.pageTextLight }}>
          {resultSummary}
        </Paragraph>
      )}
      <Paragraph style={{ margin: 0 }}>
        <Trans>Starting unfunded debt amount</Trans>
      </Paragraph>
      <InitialFocus>
        <AmountInput
          value={manualAmount}
          onUpdate={setManualAmount}
          style={{ width: 160 }}
        />
      </InitialFocus>
      {error && <FormError>{error}</FormError>}
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          variant="normal"
          isDisabled={busy}
          onPress={() => {
            setResultSummary(null);
            setPendingUnexplained(false);
            setStep('choose');
          }}
        >
          <Trans>Back</Trans>
        </Button>
        <Button
          variant="primary"
          isDisabled={busy}
          onPress={() => {
            void runManualSeed();
          }}
        >
          <Trans>Seed debt</Trans>
        </Button>
        {pendingUnexplained && (
          <Button
            variant="bare"
            isDisabled={busy}
            onPress={() => {
              setResultSummary(
                t(
                  'Debt tracking enabled without seeding the unexplained balance.',
                ),
              );
              setStep('result');
            }}
          >
            <Trans>Skip seed</Trans>
          </Button>
        )}
      </View>
    </View>
  );

  const resultBody = (close: () => void) => (
    <View style={{ gap: spacing.md }}>
      <Paragraph style={{ margin: 0 }}>{resultSummary}</Paragraph>
      <Paragraph style={{ margin: 0, color: theme.pageTextLight }}>
        <Trans>
          Next: assign Planned dollars under Card payments on the budget if you
          need extra principal, then use Pay Available on this account.
        </Trans>
      </Paragraph>
      <Button variant="primary" onPress={close}>
        <Trans>Done</Trans>
      </Button>
    </View>
  );

  const title = t('Enable debt tracking');

  if (isNarrowWidth) {
    return (
      <MobileSheet name="enable-debt-tracking" title={title} isLoading={busy}>
        {({ close }) => (
          <MobileSheetSection>
            {step === 'choose' && (
              <>
                <Text
                  style={{
                    ...styles.smallText,
                    color: theme.pageTextLight,
                    padding: `0 ${spacing.md}px ${spacing.sm}px`,
                  }}
                >
                  <Trans>
                    Track Payment Available and Unfunded debt without
                    recategorizing spend. Assign Planned on the budget; pay from
                    the account.
                  </Trans>
                </Text>
                <MobileSheetRow
                  label={t('Replay history (recommended)')}
                  onPress={() => setStep('case-a')}
                />
                <MobileSheetRow
                  label={t('Seed from a debt category')}
                  onPress={() => setStep('case-b')}
                />
                <MobileSheetRow
                  label={t('Enter starting debt manually')}
                  onPress={() => {
                    setPendingUnexplained(false);
                    setResultSummary(null);
                    setStep('manual');
                  }}
                />
              </>
            )}
            {step === 'case-a' && (
              <View style={{ padding: spacing.md, gap: spacing.md }}>
                <Paragraph style={{ margin: 0 }}>
                  <Trans>
                    Actual will walk this account's history, treat inbound
                    transfers as debt payments, and set unfunded debt from
                    unfunded spend.
                  </Trans>
                </Paragraph>
                {error && <FormError>{error}</FormError>}
                <MobileSheetActions
                  onCancel={() => setStep('choose')}
                  onConfirm={() => {
                    void runCaseA();
                  }}
                  confirmLabel={t('Enable from history')}
                />
              </View>
            )}
            {step === 'case-b' && (
              <View style={{ padding: spacing.md, gap: spacing.md }}>
                <Paragraph style={{ margin: 0 }}>
                  <Trans>Pick the category you used for carrying debt.</Trans>
                </Paragraph>
                <MobileSheetCategoryPicker
                  categoryGroups={categoryGroups}
                  valueName={category?.name}
                  onSelect={id => {
                    setCategoryId(id ?? '');
                    setError(null);
                  }}
                />
                {error && <FormError>{error}</FormError>}
                <MobileSheetActions
                  onCancel={() => setStep('choose')}
                  onConfirm={() => {
                    void runCaseB();
                  }}
                  confirmLabel={t('Seed from category')}
                />
              </View>
            )}
            {step === 'manual' && (
              <View style={{ padding: spacing.md }}>{manualBody}</View>
            )}
            {step === 'result' && (
              <View style={{ padding: spacing.md }}>{resultBody(close)}</View>
            )}
          </MobileSheetSection>
        )}
      </MobileSheet>
    );
  }

  return (
    <Modal name="enable-debt-tracking">
      {({ state }) => (
        <>
          <ModalHeader
            title={title}
            rightContent={<ModalCloseButton onPress={() => state.close()} />}
          />
          <Form
            onSubmit={(e: FormEvent) => e.preventDefault()}
            style={{ padding: spacing.md, maxWidth: 480 }}
          >
            {step === 'choose' && chooseBody}
            {step === 'case-a' && caseABody}
            {step === 'case-b' && caseBDesktopBody}
            {step === 'manual' && manualBody}
            {step === 'result' && resultBody(() => state.close())}
          </Form>
        </>
      )}
    </Modal>
  );
}
