import type { QuoteLane } from './supabase';
import { normalizeCountryCode } from './constants';

/**
 * Lane math for Mass Update.
 *
 * One place that knows (a) which sections count toward a lane's total, (b) how the lane total is
 * built, and (c) what else must be recalculated when Mass Update changes a field.
 * Rules follow "Business Rules for Service & Trip Type V2" and the lane details panel.
 * Pure functions: no database access.
 */

export interface FuelProgram {
  customer_fuel_program: boolean;
  fuel_program_type: string;
  fuel_program_method: string; // 'per_mile' | 'percentage'
  fuel_rate_per_mile: number;
}

export const NO_PROGRAM: FuelProgram = { customer_fuel_program: false, fuel_program_type: 'FRPM', fuel_program_method: 'per_mile', fuel_rate_per_mile: 0 };

export interface LaneMathContext {
  /** Fuel program of the lane's Partner Account */
  account: FuelProgram;
  /** Today's Fuel Rate of the quote the lane belongs to */
  todayFuel: number;
}

export type MassUpdateFieldKey =
  | 'us_rate' | 'us_rate_per_mile' | 'us_fuel_rate'
  | 'mx_rate' | 'mx_rate_per_mile' | 'mx_fuel_rate'
  | 'border_crossing_fee';

export interface MassUpdateChange {
  fieldKey: MassUpdateFieldKey;
  fieldLabel: string;
  operation: 'increase' | 'discount';
  valueType: 'percentage' | 'amount';
  value: number;
}

type Side = 'us' | 'mx';
type LaneRecord = Record<string, unknown>;

/** Rates per mile and fuel rates per mile are kept to the cent, like the lane grid and the PDF show them. */
const PER_MILE_DECIMALS = 2;

/**
 * Business rule (Dec 2026): when a selected change cannot be applied to a lane, the new quote is still
 * created but it is not sent to the customer; it waits for a manual review.
 * This switch decides whether "the section does not apply to this lane" (for example a US change on a
 * Loop lane) also counts as a reason for that review. Set it to false to let those quotes be sent.
 */
const REVIEW_WHEN_SECTION_DOES_NOT_APPLY = true;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const roundTo = (value: number, decimals: number): number => {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
};
const round2 = (value: number) => roundTo(value, 2);
const round4 = (value: number) => roundTo(value, 4);

const isPercentProgram = (a: FuelProgram) =>
  a.customer_fuel_program && (a.fuel_program_method === 'percentage' || a.fuel_program_type === 'PERCENT');

/* ====================== Which sections count ====================== */

export interface SectionState {
  /** US section counts toward the lane total */
  us: boolean;
  /** MX section counts toward the lane total */
  mx: boolean;
  /** Border crossing fee counts toward the lane total */
  borderFee: boolean;
  /** Border crossing fee can be charged on this lane (it is not locked at $0.00) */
  borderFeeEditable: boolean;
  /** Lane-level (not per-section) accessorials count toward the lane total */
  generalAccessorials: boolean;
}

export function laneSectionState(lane: Partial<QuoteLane>): SectionState {
  const service = (lane.service_type || '').trim().toLowerCase();
  const borderCrossingOnly = !!lane.border_crossing_only;

  if (borderCrossingOnly && service !== 'domestic') {
    return { us: true, mx: false, borderFee: true, borderFeeEditable: true, generalAccessorials: false };
  }

  // Door to Door - Split Billing: each leg bills one side, decided by the countries of the leg
  if (service === 'door to door' && lane.split_billing_group) {
    const index = lane.split_billing_index || 1;
    const origin = normalizeCountryCode(lane.origin_country_code);
    const destination = normalizeCountryCode(lane.destination_country_code);
    let usDisabled: boolean;
    let mxDisabled: boolean;
    let feeDisabled: boolean;

    if (lane.trip_type === 'One Way' && index === 1 && origin) {
      usDisabled = origin === 'MX';
      mxDisabled = origin !== 'MX';
      feeDisabled = origin !== 'MX';
    } else {
      const crossBorder = !!origin && !!destination && origin !== destination;
      const sameNonMx = !!origin && !!destination && origin === destination && origin !== 'MX';
      const anyMx = origin === 'MX' || destination === 'MX';
      if (crossBorder) {
        usDisabled = true;
        mxDisabled = false;
      } else if (sameNonMx) {
        usDisabled = false;
        mxDisabled = true;
      } else {
        const known = origin || destination;
        usDisabled = known === 'MX';
        mxDisabled = !!known && known !== 'MX';
      }
      feeDisabled = !anyMx;
    }

    const usOnly = !usDisabled && mxDisabled;
    return { us: !usDisabled, mx: !mxDisabled, borderFee: !usOnly, borderFeeEditable: !usOnly && !feeDisabled, generalAccessorials: false };
  }

  if (service === 'loop' || service === 'loop service') {
    // Loop - Border Crossing Only (Business Rules V3): the US portion is the one that counts
    return { us: borderCrossingOnly, mx: !borderCrossingOnly, borderFee: true, borderFeeEditable: true, generalAccessorials: false };
  }
  if (service === 'domestic') {
    return { us: true, mx: false, borderFee: false, borderFeeEditable: false, generalAccessorials: false };
  }
  // Door to Door - Round Trip, return lane: only one portion plus the border fee
  if (service === 'door to door' && lane.trip_type === 'Round Trip' && lane.is_primary_lane === false) {
    return { us: borderCrossingOnly, mx: !borderCrossingOnly, borderFee: true, borderFeeEditable: true, generalAccessorials: false };
  }
  return { us: true, mx: !borderCrossingOnly, borderFee: true, borderFeeEditable: true, generalAccessorials: true };
}

/* ====================== Totals ====================== */

export interface SideTotals {
  active: boolean;
  miles: number;
  rateType: 'RPM' | 'FLT';
  /** Rate per mile in effect: the stored one when the lane is priced per mile, otherwise line haul / miles */
  ratePerMile: number;
  /** Stored line haul */
  lineHaul: number;
  /** Fuel rate per mile in effect (customer program or the lane's own) */
  fuelRate: number;
  /** Today's Fuel minus the program fuel rate, when positive (customer fuel program only) */
  fuelDifference: number;
  /** Line haul plus the fuel difference charged per mile */
  lineHaulWithDifference: number;
  fuelTotal: number;
  accessorials: number;
  portion: number;
}

export interface LaneTotals {
  us: SideTotals;
  mx: SideTotals;
  borderFee: number;
  laneTotal: number;
}

function sideRateType(lane: LaneRecord, side: Side, program: boolean): 'RPM' | 'FLT' {
  if (program) return 'RPM';
  const raw = String(lane[`${side}_rate_type`] || lane.rate_type || 'RPM');
  return raw === 'RPM' ? 'RPM' : 'FLT';
}

function accessorialsTotal(lane: LaneRecord, side: Side): number {
  const list = lane[`${side}_accessorials_list`];
  if (Array.isArray(list) && list.length > 0) {
    return list.reduce((sum: number, item: { unit_type?: string; rate?: number; miles?: number }) => {
      if (item?.unit_type === 'RPM') return sum + num(item.rate) * num(item.miles);
      return sum + num(item?.rate);
    }, 0);
  }
  return num(lane[`${side}_accessorials_amount`]);
}

function sideTotals(lane: LaneRecord, side: Side, active: boolean, ctx: LaneMathContext): SideTotals {
  const program = !!ctx.account.customer_fuel_program;
  const percent = isPercentProgram(ctx.account);
  const miles = num(lane[`${side}_miles`]);
  const storedRpm = num(lane[`${side}_rate_per_mile`]);
  const lineHaul = num(lane[`${side}_rate`]);
  const storedFuel = num(lane[`${side}_fuel_rate`]);
  const fuelIncluded = !!lane[`${side}_fuel_included_in_line_haul`];
  const estimated = num(lane[`estimated_total_${side}_section`]);
  const rateType = sideRateType(lane, side, program);
  const ratePerMile = isPricedPerMile(rateType, miles, storedRpm, lineHaul) ? storedRpm : (miles > 0 ? lineHaul / miles : storedRpm);

  let fuelRate = storedFuel;
  let estimateMissing = false;
  if (program && !percent) {
    fuelRate = num(ctx.account.fuel_rate_per_mile);
  } else if (program && percent) {
    estimateMissing = estimated <= 0;
    fuelRate = !estimateMissing && miles > 0 ? (estimated * (num(ctx.account.fuel_rate_per_mile) / 100)) / miles : 0;
  }

  const fuelDifference = program && !estimateMissing && fuelRate < ctx.todayFuel ? roundTo(ctx.todayFuel - fuelRate, 6) : 0;
  const lineHaulWithDifference = lineHaul + miles * fuelDifference;
  const fuelTotal = program ? miles * fuelRate : (fuelIncluded ? 0 : miles * storedFuel);
  const accessorials = accessorialsTotal(lane, side);
  const portion = active ? lineHaulWithDifference + accessorials + fuelTotal : 0;

  return { active, miles, rateType, ratePerMile, lineHaul, fuelRate, fuelDifference, lineHaulWithDifference, fuelTotal, accessorials, portion };
}

export function computeLaneTotals(lane: Partial<QuoteLane>, ctx: LaneMathContext): LaneTotals {
  const record = lane as unknown as LaneRecord;
  const state = laneSectionState(lane);
  const us = sideTotals(record, 'us', state.us, ctx);
  const mx = sideTotals(record, 'mx', state.mx, ctx);
  const borderFee = state.borderFee ? num(lane.border_crossing_fee) : 0;
  const general = state.generalAccessorials ? num(lane.accessorials_amount) : 0;
  const laneTotal = round2(us.portion + mx.portion + borderFee + general);
  return { us, mx, borderFee, laneTotal };
}

/* ====================== Applying a Mass Update ====================== */

export type NotAppliedCode = 'section' | 'no_miles' | 'fuel_program' | 'fuel_included' | 'zero' | 'negative' | 'too_small' | 'conflict';

export interface ChangeOutcome {
  fieldKey: MassUpdateFieldKey;
  fieldLabel: string;
  valueType: 'percentage' | 'amount';
  applied: boolean;
  /** Why the change could not be applied (only when applied is false) */
  code?: NotAppliedCode;
  reason?: string;
  /** True when this unapplied change sends the quote to a manual review */
  review?: boolean;
  current: number;
  next: number;
}

export interface DerivedRow {
  label: string;
  current: number;
  next: number;
}

export interface MassUpdateLaneResult {
  /** The lane with every changed and recalculated field */
  lane: Partial<QuoteLane>;
  outcomes: ChangeOutcome[];
  /** Values that moved because of the changes (line haul, rate per mile, total fuel) */
  derived: DerivedRow[];
  /** Lane total after the changes */
  newTotals: LaneTotals;
  /** True when at least one selected change could not be applied to this lane */
  needsReview: boolean;
}

export function describeChange(change: MassUpdateChange): string {
  const sign = change.operation === 'increase' ? '+' : '-';
  return change.valueType === 'percentage' ? `${sign}${change.value}%` : `${sign}$${change.value.toFixed(2)}`;
}

function changeFactor(change: MassUpdateChange): number {
  return change.operation === 'increase' ? 1 + change.value / 100 : 1 - change.value / 100;
}

function targetValue(current: number, change: MassUpdateChange): number {
  if (change.valueType === 'percentage') return current * changeFactor(change);
  return change.operation === 'increase' ? current + change.value : current - change.value;
}

/** Decimals a per-mile rate is kept with: the cent, or finer when the lane already uses a finer rate (up to 4). */
function perMileDecimals(current: number): number {
  let text = round4(current).toFixed(4);
  while (text.endsWith('0')) text = text.slice(0, -1);
  const decimals = text.length - text.indexOf('.') - 1;
  return Math.min(4, Math.max(PER_MILE_DECIMALS, decimals));
}

/**
 * A section is priced per mile when it has a rate per mile, miles, and a line haul that matches
 * miles x rate (within the rounding of a rate kept to the cent). Otherwise the line haul is the price
 * (flat-rate lanes, and lanes that only carry a line haul, e.g. imported ones).
 */
function isPricedPerMile(rateType: 'RPM' | 'FLT', miles: number, storedRpm: number, lineHaul: number): boolean {
  if (rateType !== 'RPM' || storedRpm <= 0 || miles <= 0) return false;
  return Math.abs(lineHaul - miles * storedRpm) <= miles * 0.005 + 0.01;
}

const SIDE_LABEL: Record<Side, string> = { us: 'US', mx: 'MX' };

function applySide(
  side: Side,
  original: LaneRecord,
  next: LaneRecord,
  changes: MassUpdateChange[],
  active: boolean,
  ctx: LaneMathContext,
  outcomes: ChangeOutcome[],
  derived: DerivedRow[],
): void {
  const label = SIDE_LABEL[side];
  const rateKey = `${side}_rate`;
  const rpmKey = `${side}_rate_per_mile`;
  const fuelKey = `${side}_fuel_rate`;
  const program = !!ctx.account.customer_fuel_program;
  const miles = num(original[`${side}_miles`]);
  const lineHaul = num(original[rateKey]);
  const storedRpm = num(original[rpmKey]);
  const storedFuel = num(original[fuelKey]);
  const fuelIncluded = !!original[`${side}_fuel_included_in_line_haul`];
  const rateType = sideRateType(original, side, program);
  const perMile = isPricedPerMile(rateType, miles, storedRpm, lineHaul);
  const effectiveRpm = perMile ? storedRpm : (miles > 0 ? lineHaul / miles : storedRpm);

  let rpmChange = changes.find(c => c.fieldKey === rpmKey);
  let lineHaulChange = changes.find(c => c.fieldKey === rateKey);
  const fuelChange = changes.find(c => c.fieldKey === fuelKey);

  const fail = (change: MassUpdateChange, current: number, code: NotAppliedCode, reason: string) => {
    outcomes.push({ fieldKey: change.fieldKey, fieldLabel: change.fieldLabel, valueType: change.valueType, applied: false, code, reason, current, next: current });
  };
  const ok = (change: MassUpdateChange, current: number, value: number) => {
    outcomes.push({ fieldKey: change.fieldKey, fieldLabel: change.fieldLabel, valueType: change.valueType, applied: true, current, next: value });
  };
  const notApplicable = `${label} section does not apply to this lane`;
  const noMiles = `No ${label} miles captured`;

  // Line Haul and Rate Per Mile move together: if both were selected, the lane uses the one that matches how it is priced
  if (rpmChange && lineHaulChange) {
    if (perMile) {
      fail(lineHaulChange, lineHaul, 'conflict', 'Lane is priced per mile: the Rate Per Mile change was used');
      lineHaulChange = undefined;
    } else {
      fail(rpmChange, effectiveRpm, 'conflict', 'Lane is priced by its line haul: the Line Haul change was used');
      rpmChange = undefined;
    }
  }

  if (rpmChange) {
    const change = rpmChange;
    const percentage = change.valueType === 'percentage';
    const target = targetValue(effectiveRpm, change);
    if (!active) {
      fail(change, effectiveRpm, 'section', notApplicable);
    } else if (target < 0) {
      fail(change, effectiveRpm, 'negative', 'Discount is larger than the current value');
    } else if (perMile) {
      // Rate per mile is the price: the new rate drives the line haul
      const newRpm = roundTo(target, perMileDecimals(storedRpm));
      if (newRpm === roundTo(storedRpm, perMileDecimals(storedRpm))) {
        fail(change, effectiveRpm, 'too_small', 'Change is too small to move the rate per mile');
      } else {
        const newLineHaul = round2(miles * newRpm);
        next[rpmKey] = newRpm;
        next[rateKey] = newLineHaul;
        ok(change, effectiveRpm, newRpm);
        derived.push({ label: `${label} Line Haul`, current: lineHaul, next: newLineHaul });
      }
    } else if (lineHaul === 0) {
      fail(change, effectiveRpm, 'zero', 'Line haul is 0: nothing to update');
    } else if (miles > 0) {
      // Line haul is the price: move it by the change per mile and restate the rate per mile
      const newLineHaul = round2(miles * target);
      if (newLineHaul === round2(lineHaul)) {
        fail(change, effectiveRpm, 'too_small', 'Change is too small to move the line haul');
      } else {
        const newRpm = round4(newLineHaul / miles);
        next[rateKey] = newLineHaul;
        next[rpmKey] = newRpm;
        ok(change, effectiveRpm, newRpm);
        derived.push({ label: `${label} Line Haul`, current: lineHaul, next: newLineHaul });
      }
    } else if (percentage) {
      // No miles: a percentage still scales the line haul (and the rate, if there is one) by the same factor
      const factor = changeFactor(change);
      const newLineHaul = round2(lineHaul * factor);
      if (newLineHaul === round2(lineHaul)) {
        fail(change, effectiveRpm, 'too_small', 'Change is too small to move the line haul');
      } else {
        const newRpm = round4(storedRpm * factor);
        next[rateKey] = newLineHaul;
        next[rpmKey] = newRpm;
        ok(change, effectiveRpm, newRpm);
        derived.push({ label: `${label} Line Haul`, current: lineHaul, next: newLineHaul });
      }
    } else {
      fail(change, effectiveRpm, 'no_miles', `${noMiles}: the line haul cannot be recalculated`);
    }
  }

  if (lineHaulChange) {
    const change = lineHaulChange;
    const percentage = change.valueType === 'percentage';
    const target = round2(targetValue(lineHaul, change));
    if (!active) {
      fail(change, lineHaul, 'section', notApplicable);
    } else if (lineHaul === 0) {
      fail(change, lineHaul, 'zero', 'Line haul is 0: nothing to update');
    } else if (target < 0) {
      fail(change, lineHaul, 'negative', 'Discount is larger than the current value');
    } else if (target === round2(lineHaul)) {
      fail(change, lineHaul, 'too_small', 'Change is too small to move the line haul');
    } else if (miles > 0) {
      const newRpm = round4(target / miles);
      next[rateKey] = target;
      next[rpmKey] = newRpm;
      ok(change, lineHaul, target);
      derived.push({ label: `${label} Rate Per Mile`, current: effectiveRpm, next: newRpm });
    } else {
      // No miles: the line haul is the price; a rate per mile, if any, follows a percentage change
      next[rateKey] = target;
      if (percentage && storedRpm > 0) {
        const newRpm = round4(storedRpm * changeFactor(change));
        next[rpmKey] = newRpm;
        derived.push({ label: `${label} Rate Per Mile`, current: storedRpm, next: newRpm });
      }
      ok(change, lineHaul, target);
    }
  }

  if (fuelChange) {
    const change = fuelChange;
    const decimals = perMileDecimals(storedFuel);
    const target = roundTo(targetValue(storedFuel, change), decimals);
    if (!active) {
      fail(change, storedFuel, 'section', notApplicable);
    } else if (program) {
      fail(change, storedFuel, 'fuel_program', "Fuel rate is set by the customer's Fuel Program");
    } else if (fuelIncluded) {
      fail(change, storedFuel, 'fuel_included', 'Fuel is included in the line haul');
    } else if (miles <= 0) {
      fail(change, storedFuel, 'no_miles', `${noMiles}: fuel cannot be calculated`);
    } else if (storedFuel === 0) {
      fail(change, storedFuel, 'zero', 'Fuel rate is 0: nothing to update');
    } else if (target < 0) {
      fail(change, storedFuel, 'negative', 'Discount is larger than the current value');
    } else if (target === roundTo(storedFuel, decimals)) {
      fail(change, storedFuel, 'too_small', 'Change is too small to move the fuel rate per mile');
    } else {
      next[fuelKey] = target;
      ok(change, storedFuel, target);
      derived.push({ label: `${label} Total Fuel`, current: round2(miles * storedFuel), next: round2(miles * target) });
    }
  }
}

/**
 * Applies the selected changes to one lane and recalculates everything that depends on them.
 * A change that cannot be applied leaves its field untouched and is reported in `outcomes`.
 * `ctx` must carry the fuel program of the lane's account and the Today's Fuel of the quote the
 * resulting lane will live in.
 */
export function applyMassUpdate(lane: Partial<QuoteLane>, changes: MassUpdateChange[], ctx: LaneMathContext): MassUpdateLaneResult {
  const original = lane as unknown as LaneRecord;
  const next: LaneRecord = { ...original };
  const outcomes: ChangeOutcome[] = [];
  const derived: DerivedRow[] = [];
  const state = laneSectionState(lane);

  applySide('us', original, next, changes, state.us, ctx, outcomes, derived);
  applySide('mx', original, next, changes, state.mx, ctx, outcomes, derived);

  const feeChange = changes.find(c => c.fieldKey === 'border_crossing_fee');
  if (feeChange) {
    const fee = num(original.border_crossing_fee);
    const target = round2(targetValue(fee, feeChange));
    const fail = (code: NotAppliedCode, reason: string) => {
      outcomes.push({ fieldKey: feeChange.fieldKey, fieldLabel: feeChange.fieldLabel, valueType: feeChange.valueType, applied: false, code, reason, current: fee, next: fee });
    };
    if (!state.borderFeeEditable) {
      fail('section', 'Border crossing fee does not apply to this lane');
    } else if (fee === 0) {
      fail('zero', 'Border crossing fee is 0: nothing to update');
    } else if (target < 0) {
      fail('negative', 'Discount is larger than the current value');
    } else if (target === round2(fee)) {
      fail('too_small', 'Change is too small to move the border crossing fee');
    } else {
      next.border_crossing_fee = target;
      outcomes.push({ fieldKey: feeChange.fieldKey, fieldLabel: feeChange.fieldLabel, valueType: feeChange.valueType, applied: true, current: fee, next: target });
    }
  }

  // Keep the outcomes in the order the fields were selected
  const order = changes.map(c => c.fieldKey);
  outcomes.sort((a, b) => order.indexOf(a.fieldKey) - order.indexOf(b.fieldKey));

  for (const outcome of outcomes) {
    if (outcome.applied) continue;
    outcome.review = outcome.code === 'conflict' ? false : outcome.code === 'section' ? REVIEW_WHEN_SECTION_DOES_NOT_APPLY : true;
  }

  const updated = next as unknown as Partial<QuoteLane>;
  const newTotals = computeLaneTotals(updated, ctx);

  // With a customer fuel program the fuel difference is stored on the lane: keep it in step
  if (ctx.account.customer_fuel_program) {
    next.us_fuel_difference = state.us ? newTotals.us.fuelDifference : 0;
    next.mx_fuel_difference = state.mx ? newTotals.mx.fuelDifference : 0;
  }

  return { lane: updated, outcomes, derived, newTotals, needsReview: outcomes.some(o => !o.applied && o.review) };
}
