// Demo app data: the "app data" step of the M3 seed plan (ARCHITECTURE.md section 7), brought
// forward in M2 so a fresh site can attribute and match the fixture CSV (DECISIONS.md M2-4).
// Writes the demo vendor, its contacts, the SOW (rates, roster with aliases, milestone) and the
// October invoice with its ledger rows and its one OPEN contest, all marked demo = 1. Jira objects
// (projects, tickets, worklogs) are the M3 seeder's job; until then the matched lines show what
// the site really holds.
import { serializeInvoiceCsv } from '../core/csv';
import { hashId, sha256Hex } from '../core/ids';
import type { DemoFixture } from '../core/fixtures/demo';
import type { IsoInstant } from '../core/types';
import type { RepoPort } from '../ports';

export interface DemoAppDataResult {
  vendorId: string;
  sowId: string;
  octoberInvoiceId: string;
  octoberCreated: boolean;
}

export async function seedDemoAppData(repo: RepoPort, fx: DemoFixture, contactAccountIds: string[], now: IsoInstant): Promise<DemoAppDataResult> {
  await repo.saveVendor({ id: fx.vendorId, name: fx.vendorName, demo: true }, now);
  for (const accountId of [...new Set(contactAccountIds.filter(Boolean))]) await repo.addVendorContact(fx.vendorId, accountId, true);
  await repo.saveSow({
    sow: fx.sow,
    vendorId: fx.vendorId,
    name: 'Checkout programme (demo)',
    activeFrom: fx.sow.roster.reduce((min, r) => (r.activeFrom < min ? r.activeFrom : min), fx.anchor),
    people: fx.cast.map((p) => ({ personKey: p.personKey, displayName: p.displayName, alias: p.alias })),
    demo: true,
  });

  // October: adopt it when it exists (its contest may have been answered since); never rewrite.
  const oct = fx.october;
  const octId = oct.header.invoiceId;
  const existing = await repo.getInvoiceRow(octId);
  if (!existing) {
    await repo.replaceLines(octId, oct.lines);
    for (const line of oct.lines) {
      if (line.verdicts.length) await repo.saveVerdicts(octId, line.id, line.verdicts, 1);
      if (line.contest) {
        await repo.saveContest({ invoiceId: octId, vendorId: fx.vendorId, lineId: line.id, state: line.contest.state, openedAt: line.contest.openedAt, note: 'The work was done in a pairing session; see the attached notes.' });
      }
    }
    await repo.insertLedger(fx.vendorId, hashId([octId, 'demo-release']), fx.ledger, oct.header.submittedAt, true);
    await repo.saveInvoiceRow({
      header: oct.header,
      state: oct.state,
      sowId: fx.sow.id,
      issueKey: null,
      source: 'demo',
      csvSha256: sha256Hex(serializeInvoiceCsv(oct.header, oct.lines)),
      matchSeq: 1,
      linesTotal: oct.lines.length,
      linesDone: oct.lines.length,
      createdBy: null,
      matchedAt: oct.header.submittedAt,
      closedAt: null,
      demo: true,
    });
  }
  return { vendorId: fx.vendorId, sowId: fx.sow.id, octoberInvoiceId: octId, octoberCreated: !existing };
}

/** The November invoice of the fixture as the vendor would paste it. */
export function demoInvoiceCsv(fx: DemoFixture): string {
  return serializeInvoiceCsv(fx.november.header, fx.november.lines);
}
