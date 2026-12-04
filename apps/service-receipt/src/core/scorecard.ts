// Vendor scorecard. The caller passes one vendor's invoices (the rates are per vendor).
// Definitions (DECISIONS.md, fixtures-golden-receipt-demo):
//   vendorCleanLineRate = matched lines whose latest verdicts contain no objection
//                         (every verdict SUPPORTED, or none) / matched lines.
//                         A matched line is any line not PENDING.
//   buyerOverturnRate   = answered contests the buyer lost (UPHELD) / answered contests
//                         (UPHELD + REJECTED). OPEN contests are not decided yet and are left out.
// Each rate is a fraction in [0, 1]; a zero denominator gives 0, never NaN.
import type { InvoiceSnapshot, Scorecard } from './types';

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/** Zero invoices (or zero matched lines) gives rates of 0, never NaN. */
export function scorecard(invoices: InvoiceSnapshot[]): Scorecard {
  let matched = 0;
  let clean = 0;
  let answered = 0;
  let upheld = 0;
  for (const inv of invoices) {
    for (const line of inv.lines) {
      if (line.state !== 'PENDING') {
        matched += 1;
        if (line.verdicts.every((v) => v.status === 'SUPPORTED')) clean += 1;
      }
      const contest = line.contest?.state;
      if (contest === 'UPHELD' || contest === 'REJECTED') {
        answered += 1;
        if (contest === 'UPHELD') upheld += 1;
      }
    }
  }
  return { vendorCleanLineRate: ratio(clean, matched), buyerOverturnRate: ratio(upheld, answered) };
}
