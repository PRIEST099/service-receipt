// Stable identifiers. sha256 via node:crypto (allowed in core by ARCHITECTURE.md section 2).
import { createHash } from 'node:crypto';
import type { FairPayKind, InvoiceHeader, InvoiceLine } from './types';

/** Lower-case hex sha256 of the UTF-8 text. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Escape the join separator so that ['a|b', 'c'] and ['a', 'b|c'] never hash alike. A part
 * without '|' or '\' is unchanged, so ordinary ids are exactly sha256(a|b|...).
 */
function escapePart(part: string): string {
  return part.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

/** sha256(parts.join('|')) truncated to `hexLen` hex characters (default 20). */
export function hashId(parts: readonly string[], hexLen = 20): string {
  if (!Number.isInteger(hexLen) || hexLen < 1 || hexLen > 64) {
    throw new RangeError(`hashId: hexLen ${String(hexLen)} must be an integer from 1 to 64`);
  }
  return sha256Hex(parts.map(escapePart).join('|')).slice(0, hexLen);
}

/**
 * Upper-cases ASCII letters only. `toUpperCase` folds some non-ASCII letters onto ASCII ones
 * ('ı' dotless i -> 'I', 'ſ' long s -> 'S'), so two distinct invoice numbers could share an
 * invoiceId and a second invoice could hide behind the first one's paid ledger (REV-10).
 */
export function asciiUpper(s: string): string {
  return s.replace(/[a-z]+/g, (m) => m.toUpperCase());
}

/** Invoice number as the ids and the MIXED_HEADER check compare it: trimmed, ASCII upper-cased. */
export function normInvoiceNumber(invoiceNumber: string): string {
  return asciiUpper(invoiceNumber.trim());
}

const normNumber = normInvoiceNumber;

function nonNegativeInt(name: string, n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`${name} ${String(n)} must be a non-negative integer`);
  }
  return String(n);
}

/**
 * sha256(vendor|invoiceNumber|kind|person|ticket|milestone|occurrence), first 20 hex.
 * Invoice number trimmed and upper-cased; ticket key upper-cased (ASCII letters only, REV-10);
 * absent fields are ''.
 * `occurrence` separates otherwise identical rows in one file (0 for the first).
 */
export function stableLineId(h: InvoiceHeader, l: Omit<InvoiceLine, 'id'>, occurrence: number): string {
  return hashId([
    h.vendorId,
    normNumber(h.invoiceNumber),
    l.kind,
    (l.personKey ?? '').trim(),
    asciiUpper((l.ticketKey ?? '').trim()),
    (l.milestoneId ?? '').trim(),
    nonNegativeInt('stableLineId: occurrence', occurrence),
  ]);
}

/** sha256(vendor|number) first 20 hex; number trimmed and upper-cased (ASCII letters only, REV-10). */
export function invoiceId(vendorId: string, invoiceNumber: string): string {
  return hashId([vendorId, normNumber(invoiceNumber)]);
}

/** Release.id = sha256(invoiceId|seq), first 20 hex. */
export function releaseId(invoiceId: string, seq: number): string {
  return hashId([invoiceId, nonNegativeInt('releaseId: seq', seq)]);
}

/** FairPayItem.id = sha256(lineId|kind|firstEvidenceRef), first 20 hex. */
export function fairPayItemId(lineId: string, kind: FairPayKind, firstEvidenceRef: string): string {
  return hashId([lineId, kind, firstEvidenceRef]);
}
