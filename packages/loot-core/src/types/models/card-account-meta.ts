export type CardAccountMetaEntity = {
  id: string;
  minimum_payment: number | null;
  minimum_payment_month: number | null;
  plan_monthly_extra: number | null;
  plan_target_month: number | null;
  tombstone?: 0 | 1;
};
