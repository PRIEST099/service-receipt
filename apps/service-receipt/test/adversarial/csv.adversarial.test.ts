// Adversarial: CSV import, ids and unicode.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseInvoiceCsv } from '../../src/core/csv';
import { invoiceId } from '../../src/core/ids';
import { matchInvoice } from '../../src/core/match';
import type { RuleContext } from '../../src/core/types';
import { makeCtx, makeLedgerEntry } from '../helpers/builders';
import { OPTS, csv, row } from './helpers';

const ctxNoPrior = (over: Partial<RuleContext> = {}): Omit<RuleContext, 'priorLines'> => {
  const { priorLines: _p, ...rest } = makeCtx(over);
  return rest;
};

describe('C1 an unterminated quote silently swallows the rest of the invoice', () => {
  it('every data row ends up as a line or a skipped row', () => {
    const text = csv(
      row({ line_no: '1', ticket: 'CHK-1' }),
      row({ line_no: '2', ticket: 'CHK-2', description: '"Login fix for 8in monitor' }),
      row({ line_no: '3', ticket: 'CHK-3' }),
      row({ line_no: '4', ticket: 'CHK-4' }),
    );
    const r = parseInvoiceCsv(text, OPTS);
    // Currently: 2 lines, 0 skipped, no warning. Rows 3 and 4 ($1,920) become part of line 2's description.
    expect(r.lines.length + r.skipped.length).toBe(4);
  });

  it('property: no data row vanishes whatever raw text the description cell holds', () => {
    const desc = fc.string({ maxLength: 12 }).map((s) => s.replace(/[\r\n]/g, ' '));
    fc.assert(
      fc.property(fc.array(desc, { minLength: 1, maxLength: 6 }), (descs) => {
        const rows = descs.map((d, i) => row({ line_no: String(i + 1), ticket: `CHK-${i + 1}`, description: d }));
        const r = parseInvoiceCsv(csv(...rows), OPTS);
        if (r.header === null && r.warnings.length > 0) return; // whole-file refusal is visible
        expect(r.lines.length + r.skipped.length).toBe(descs.length);
      }),
      { numRuns: 400 },
    );
  });
});

describe('C2 Unicode normalisation of person keys', () => {
  it('a person typed in NFD (José) is the rostered NFC person (José)', () => {
    const nfd = 'José';
    const nfc = 'José';
    const parsed = parseInvoiceCsv(csv(row({ person: nfd })), OPTS);
    const ctx = ctxNoPrior({
      invoice: parsed.header!,
      sow: { ...makeCtx().sow, roster: [{ personKey: nfc, role: 'dev', activeFrom: '2026-01-01' }] },
      tickets: { 'CHK-1': { ...makeCtx().tickets['CHK-1']!, footprints: [{ personKey: nfc, kind: 'assignee', at: '2026-11-03T10:00:00.000Z' }], worklogs: [] } },
    });
    const [r] = matchInvoice(parsed.lines, ctx);
    // Currently UNSUPPORTED (NOT_ON_ROSTER, full $960) plus NO_FOOTPRINT.
    expect(r!.status).toBe('SUPPORTED');
  });
});

describe('C3 invoice-number case folding merges distinct invoices', () => {
  it('"ınv-7" (dotless i) and "INV-7" get different invoice ids', () => {
    expect(invoiceId('vendor-1', 'ınv-7')).not.toBe(invoiceId('vendor-1', 'INV-7'));
  });

  it('so a second invoice cannot hide behind the paid ledger of the first', () => {
    const paid = makeLedgerEntry({ invoiceId: invoiceId('vendor-1', 'INV-7'), periodStart: '2026-11-01', periodEnd: '2026-11-30' });
    const parsed = parseInvoiceCsv(csv(row({ invoice_number: 'ınv-7' })), OPTS);
    const [r] = matchInvoice(parsed.lines, ctxNoPrior({ invoice: parsed.header!, ledger: [paid] }));
    // Currently SUPPORTED: billedTwice skips ledger rows "of this invoice".
    expect(r!.verdicts.find((v) => v.rule === 'BILLED_TWICE')?.status).toBe('UNSUPPORTED');
  });
});
