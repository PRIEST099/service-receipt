// Service Receipt issue panel (UI Kit). M2: money tiles, the coloured line table, line detail with
// evidence, and the paste-CSV ingest with a preview. Status is always text plus a design-token
// colour (ARCHITECTURE.md section 6). All arithmetic happens in the resolver.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  Code,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const TEMPLATE_HEADER =
  'invoice_number,vendor,period_start,period_end,line_no,kind,person,role,ticket,hours,rate,amount,milestone,description';

const LINE_APPEARANCE = {
  PENDING: 'default',
  CLEAN: 'success',
  FLAGGED: 'danger',
  CONTESTED: 'warning',
  REJECTED: 'removed',
  SETTLED: 'information',
};

const INVOICE_LABEL = {
  DRAFT: 'Draft',
  BLOCKED_ARREARS: 'Held: vendor owes answers',
  RECEIVED: 'Received',
  MATCHING: 'Matching',
  MATCH_FAILED: 'Match failed',
  IN_REVIEW: 'In review',
  CLOSED: 'Closed',
};

const RULE_LABEL = {
  BILLED_TWICE: 'Billed twice',
  NOT_ON_ROSTER: 'Not on roster',
  RATE_DRIFT: 'Rate above card',
  OUT_OF_SCOPE: 'Out of scope',
  CAP_OVERRUN: 'Over the SOW cap',
  LATE_EVIDENCE: 'Late evidence',
  ACCEPTANCE_NOT_MET: 'Acceptance not met',
  ACCEPTED_BEFORE_PERIOD: 'Accepted before period',
  NO_FOOTPRINT: 'No footprint',
};

const tile = xcss({
  padding: 'space.100',
  borderRadius: 'border.radius',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
  minWidth: '120px',
});

const MoneyTile = ({ label, value, tone }) => (
  <Box xcss={tile}>
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">{label}</Text>
      <Text weight="bold" color={tone}>{value}</Text>
    </Stack>
  </Box>
);

const ReceiptHeader = ({ invoice }) => (
  <Stack space="space.100">
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Heading size="small">Invoice {invoice.invoiceNumber}</Heading>
      <Lozenge appearance={invoice.state === 'MATCH_FAILED' ? 'removed' : invoice.state === 'IN_REVIEW' ? 'inprogress' : 'default'}>
        {INVOICE_LABEL[invoice.state] || invoice.state}
      </Lozenge>
    </Inline>
    <Text color="color.text.subtle">
      {invoice.vendorName}, period {invoice.periodStart} to {invoice.periodEnd}, submitted {invoice.submittedAt.slice(0, 16).replace('T', ' ')} UTC
    </Text>
    <Inline space="space.100" shouldWrap>
      <MoneyTile label="Invoiced" value={invoice.totals.invoiced.text} />
      <MoneyTile label="Released" value={invoice.totals.released.text} tone="color.text.success" />
      <MoneyTile label="Held" value={invoice.totals.held.text} />
      <MoneyTile label="Disputed" value={invoice.totals.disputed.text} tone={invoice.totals.disputed.cents > 0 ? 'color.text.danger' : undefined} />
      <MoneyTile label="Credited" value={invoice.totals.credited.text} />
    </Inline>
    <Inline space="space.100" shouldWrap>
      {Object.entries(invoice.counts)
        .filter(([, n]) => n > 0)
        .map(([state, n]) => (
          <Inline key={state} space="space.050" alignBlock="center">
            <Lozenge appearance={LINE_APPEARANCE[state]}>{state}</Lozenge>
            <Badge>{n}</Badge>
          </Inline>
        ))}
    </Inline>
  </Stack>
);

const ticketLink = (key) => (key ? <Link href={`/browse/${key}`} openNewTab>{key}</Link> : null);

const LineTable = ({ lines, onOpen }) => {
  const head = {
    cells: [
      { key: 'no', content: '#', isSortable: true, width: 5 },
      { key: 'state', content: 'Status', width: 12 },
      { key: 'what', content: 'Work', width: 33 },
      { key: 'ref', content: 'Ticket', width: 12 },
      { key: 'hours', content: 'Hours', width: 8 },
      { key: 'amount', content: 'Amount', isSortable: true, width: 12 },
      { key: 'why', content: 'Finding', width: 18 },
    ],
  };
  const rows = lines.map((l) => ({
    key: l.id,
    cells: [
      { key: 'no', content: l.lineNo },
      { key: 'state', content: <Lozenge appearance={LINE_APPEARANCE[l.state]}>{l.state}</Lozenge> },
      {
        key: 'what',
        content: (
          <Stack space="space.0">
            <Text>{l.description}</Text>
            <Text size="small" color="color.text.subtle">{l.kind === 'MILESTONE' ? `Milestone ${l.milestoneId}` : l.person}</Text>
          </Stack>
        ),
      },
      { key: 'ref', content: l.kind === 'MILESTONE' ? <Text>{l.milestoneId}</Text> : ticketLink(l.ticketKey) },
      { key: 'hours', content: l.hours || '' },
      {
        key: 'amount',
        content: (
          <Stack space="space.0">
            <Text>{l.invoiced.text}</Text>
            {l.disputed.cents > 0 ? <Text size="small" color="color.text.danger">{l.disputed.text} disputed</Text> : null}
          </Stack>
        ),
      },
      {
        key: 'why',
        content: (
          <Stack space="space.050">
            {l.findings.length === 0 && l.state !== 'PENDING' ? <Text size="small" color="color.text.success">Matches the work</Text> : null}
            {l.findings.map((f) => (
              <Text key={f.rule} size="small" color={f.status === 'UNSUPPORTED' ? 'color.text.danger' : 'color.text.warning'}>
                {RULE_LABEL[f.rule] || f.rule}
              </Text>
            ))}
            {l.state !== 'PENDING' ? (
              <Button appearance="subtle" spacing="compact" onClick={() => onOpen(l)}>
                Details
              </Button>
            ) : null}
          </Stack>
        ),
      },
    ],
  }));
  return <DynamicTable caption="Invoice lines" head={head} rows={rows} rowsPerPage={50} />;
};

const EVIDENCE_LABEL = {
  worklog: 'Worklog',
  ledgerLine: 'Earlier invoice',
  sow: 'Contract',
  jqlCount: 'Jira count',
  pr: 'Pull request',
  comment: 'Comment',
  page: 'Page',
};

const evidenceNode = (e, i) => {
  if (e.type === 'ticket') return <Text key={i}>{ticketLink(e.ref)} {e.label}</Text>;
  return (
    <Inline key={i} space="space.050" alignBlock="center">
      <Lozenge>{EVIDENCE_LABEL[e.type] || e.type}</Lozenge>
      <Text>{e.label}</Text>
    </Inline>
  );
};

const FAIR_PAY_LABEL = {
  REVIEWED_LINKED_PR: 'Reviewed a linked pull request',
  COMMENTED_ON_SIBLING: 'Commented on a related ticket',
  MENTIONED_ON_TICKET: 'Mentioned on the ticket',
  REOPENED_IN_PERIOD: 'Ticket reopened in the period',
  LINKED_PAGE: 'Linked page',
};

const GRAPH_KIND = {
  COMMENT_ON_TICKET: 'Their comment on the ticket',
  COMMENT_ON_RELATED: 'Their comment on a related ticket',
  MENTIONED_ON_TICKET: 'Named in a comment on the ticket',
  MENTIONED_ON_RELATED: 'Named in a comment on a related ticket',
  LINKED_PULL_REQUEST: 'Their linked pull request',
};

/** Fair-Pay from the Teamwork Graph: looked up only when the buyer asks, shown next to the Jira-based items. */
const GraphEvidence = ({ line }) => {
  const [state, setState] = useState(null);
  const check = async () => {
    setState({ loading: true });
    try {
      const r = await invoke('graphEvidence', { lineId: line.id });
      setState(r && r.status === 'ok' ? { graph: r.graph } : { error: (r && r.message) || 'The lookup did not complete.' });
    } catch (e) {
      setState({ error: `The lookup did not complete: ${e && e.message ? e.message : String(e)}` });
    }
  };
  if (!line.ticketKey || !line.person) return null;
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text weight="bold">Teamwork Graph</Text>
        {state && state.graph ? (
          <Lozenge appearance={state.graph.status === 'FOUND' ? 'success' : state.graph.status === 'NONE' ? 'default' : 'moved'}>
            {state.graph.status === 'FOUND' ? 'Graph: evidence found' : state.graph.status === 'NONE' ? 'Graph: nothing found' : 'Graph unavailable'}
          </Lozenge>
        ) : null}
        <Button spacing="compact" isDisabled={!!(state && state.loading)} onClick={check}>
          {state && state.graph ? 'Check again' : `Look around ${line.ticketKey} in the Teamwork Graph`}
        </Button>
        {state && state.loading ? <Spinner size="small" label="Checking the Teamwork Graph" /> : null}
      </Inline>
      {state && state.graph ? <Text size="small" color="color.text.subtle">{state.graph.message}</Text> : null}
      {state && state.graph
        ? state.graph.items.map((it, i) => (
            <Inline key={i} space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance="new">{GRAPH_KIND[it.kind] || it.kind}</Lozenge>
              {it.url ? <Link href={it.url} openNewTab>{it.summary}</Link> : <Text>{it.summary}</Text>}
              {it.at ? <Text size="small" color="color.text.subtle">{it.at.slice(0, 10)}</Text> : null}
            </Inline>
          ))
        : null}
      {state && state.error ? <Text color="color.text.danger">{state.error}</Text> : null}
    </Stack>
  );
};

const LineDetail = ({ line, demoMode, onAction, onClose }) => (
  <Modal onClose={onClose} width="large">
    <ModalHeader>
      <ModalTitle>
        Line {line.lineNo}: {line.description}
      </ModalTitle>
    </ModalHeader>
    <ModalBody>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={LINE_APPEARANCE[line.state]}>{line.state}</Lozenge>
          <Text>
            Invoiced {line.invoiced.text}; held {line.held.text}; disputed {line.disputed.text}; released {line.released.text}
          </Text>
        </Inline>
        {line.findings.length === 0 ? <Text color="color.text.success">No rule objects to this line.</Text> : null}
        {line.findings.map((f) => (
          <SectionMessage key={f.rule} appearance={f.status === 'UNSUPPORTED' ? 'error' : 'warning'} title={`${RULE_LABEL[f.rule] || f.rule}: ${f.atIssue.text} at issue`}>
            <Stack space="space.050">
              <Text>{f.message}</Text>
              {f.evidence.map(evidenceNode)}
            </Stack>
          </SectionMessage>
        ))}
        {line.fairPay && line.fairPay.length ? (
          <SectionMessage appearance="information" title="Fair-Pay: evidence for the vendor's side">
            <Stack space="space.100">
              <Text>Before anything is cut, Service Receipt looked for reasons this line may be legitimate. Dismiss an item only if it does not apply.</Text>
              {line.fairPay.map((f) => (
                <Inline key={f.id} space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance={f.state === 'OPEN' ? 'new' : 'default'}>{f.state === 'OPEN' ? 'To review' : f.state === 'DISMISSED' ? 'Dismissed' : 'Conceded'}</Lozenge>
                  <Text weight="bold">{FAIR_PAY_LABEL[f.kind] || f.kind}</Text>
                  <Text>{f.summary}</Text>
                  {f.evidence.map(evidenceNode)}
                  {f.state === 'OPEN' && line.state === 'FLAGGED' ? (
                    <Button spacing="compact" appearance="subtle" onClick={() => onAction({ lineId: line.id, action: 'DISMISS_FAIR_PAY', itemId: f.id })}>Dismiss</Button>
                  ) : null}
                </Inline>
              ))}
            </Stack>
          </SectionMessage>
        ) : null}
        {line.state === 'FLAGGED' || line.state === 'CONTESTED' || (line.fairPay && line.fairPay.length) ? <GraphEvidence line={line} /> : null}
        {line.contest ? (
          <SectionMessage appearance={line.contest.state === 'OPEN' ? 'warning' : 'information'} title={line.contest.state === 'OPEN' ? 'The vendor contests this line' : `Contest ${line.contest.state.toLowerCase()}`}>
            <Text>Opened {line.contest.openedAt.slice(0, 16).replace('T', ' ')} UTC.</Text>
          </SectionMessage>
        ) : null}
        {line.supporting.length ? (
          <Stack space="space.050">
            <Text weight="bold">Checks passed</Text>
            {line.supporting.map((s) => (
              <Text key={s.rule} size="small" color="color.text.subtle">
                {RULE_LABEL[s.rule] || s.rule}: {s.message}
              </Text>
            ))}
          </Stack>
        ) : null}
      </Stack>
    </ModalBody>
    <ModalFooter>
      <ButtonGroup>
        {line.state === 'FLAGGED' ? (
          <Button appearance="warning" onClick={() => onAction({ lineId: line.id, action: 'CONCEDE' })}>Concede: pay this line</Button>
        ) : null}
        {line.state === 'FLAGGED' && demoMode ? (
          <Button appearance="subtle" onClick={() => onAction({ lineId: line.id, demo: 'contest' })}>Vendor contests (demo)</Button>
        ) : null}
        {line.state === 'CONTESTED' ? <Button appearance="primary" onClick={() => onAction({ lineId: line.id, action: 'UPHOLD' })}>Uphold: the vendor is right</Button> : null}
        {line.state === 'CONTESTED' ? <Button appearance="danger" onClick={() => onAction({ lineId: line.id, action: 'REJECT' })}>Reject the contest</Button> : null}
        <Button appearance={line.state === 'FLAGGED' || line.state === 'CONTESTED' ? 'subtle' : 'primary'} onClick={onClose}>
          Close
        </Button>
      </ButtonGroup>
    </ModalFooter>
  </Modal>
);

const GATE_COPY = {
  shortPay: { label: 'Approve short-pay', done: 'Short-pay applied: flagged lines are credited.' },
  closed: { label: 'Close invoice', done: 'Invoice closed.' },
};

const BuyerOwes = ({ items, vendorName, onAnswer, busy }) =>
  items.length ? (
    <SectionMessage appearance="warning" title={`You owe ${vendorName} ${items.length === 1 ? 'an answer' : `${items.length} answers`} on an earlier invoice`}>
      <Stack space="space.100">
        <Text>The vendor contested these lines and is still waiting. Jira will not let you short-pay this invoice until you answer.</Text>
        {items.map((b) => (
          <Inline key={b.lineId} space="space.100" alignBlock="center" shouldWrap>
            <Text weight="bold">
              {b.invoiceNumber} line {b.lineNo}
            </Text>
            <Text>{b.description}</Text>
            <Text color="color.text.subtle">{b.amount.text}, waiting since {b.since.slice(0, 10)}</Text>
            <Button spacing="compact" appearance="primary" isDisabled={busy} onClick={() => onAnswer(b, 'UPHOLD')}>Uphold</Button>
            <Button spacing="compact" isDisabled={busy} onClick={() => onAnswer(b, 'REJECT')}>Reject</Button>
          </Inline>
        ))}
      </Stack>
    </SectionMessage>
  ) : null;

const ActionBar = ({ inv, busy, run, runRecheck }) => (
  <Stack space="space.100">
    <ButtonGroup>
      <Button appearance="primary" isDisabled={busy || !inv.gates.release.allowed || inv.totals.held.cents === inv.totals.disputed.cents} onClick={() => run('release', undefined, (r) => (r.ok ? `Released ${(r.releasedCents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} to the vendor.` : r.message))}>
        Release undisputed
      </Button>
      <Button isDisabled={busy} onClick={() => run('moveTo', { role: 'shortPay' }, (r, full) => (r.ok ? GATE_COPY.shortPay.done : `${full.via === 'jira' ? 'Jira refused: ' : ''}${r.message}`), true)}>
        {GATE_COPY.shortPay.label}
      </Button>
      <Button isDisabled={busy} onClick={() => run('moveTo', { role: 'closed' }, (r, full) => (r.ok ? GATE_COPY.closed.done : `${full.via === 'jira' ? 'Jira refused: ' : ''}${r.message}`), true)}>
        {GATE_COPY.closed.label}
      </Button>
      <Button appearance="subtle" isDisabled={busy} onClick={() => runRecheck('recheck', (r) => (r.ok ? (r.changed ? `${r.changed} line(s) changed after re-checking Jira.` : 'Nothing changed in Jira.') : r.message))}>
        Re-check against Jira
      </Button>
    </ButtonGroup>
    {!inv.gates.shortPay.allowed && inv.gates.shortPay.code !== 'NOT_READY' ? (
      <Text size="small" color="color.text.subtle">Short-pay is blocked: {inv.gates.shortPay.message}</Text>
    ) : null}
  </Stack>
);

const DemoControls = ({ inv, busy, runRecheck }) => (
  <SectionMessage appearance="discovery" title="Demo controls">
    <Stack space="space.100">
      <Text>These stand in for what would happen elsewhere: engineers closing bugs, or the vendor answering from the customer portal.</Text>
      <ButtonGroup>
        <Button isDisabled={busy} onClick={() => runRecheck('demoCloseBugs', (r, full) => (r.ok ? `Closed ${full.closed.length} critical bug(s) (${full.closed.join(', ')}). ${r.changed ? `${r.changed} line(s) became payable.` : 'No line changed.'}` : r.message))}>
          Close three critical bugs
        </Button>
      </ButtonGroup>
    </Stack>
  </SectionMessage>
);

const SkippedRows = ({ skipped }) =>
  skipped && skipped.length ? (
    <SectionMessage appearance="warning" title={`${skipped.length} row(s) were skipped`}>
      <Stack space="space.050">
        {skipped.slice(0, 20).map((s) => (
          <Text key={s.row} size="small">
            Row {s.row}: {s.reason}
          </Text>
        ))}
        {skipped.length > 20 ? <Text size="small">and {skipped.length - 20} more</Text> : null}
      </Stack>
    </SectionMessage>
  ) : null;

const CsvPaste = ({ data, onSubmitted }) => {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn, payload) => {
    setBusy(true);
    setMessage(null);
    try {
      return await invoke(fn, payload);
    } catch (e) {
      setMessage({ appearance: 'error', text: `The request failed: ${String(e && e.message ? e.message : e)}` });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const doPreview = async () => {
    const r = await run('previewCsv', { csv });
    if (!r) return;
    if (r.status !== 'ok') return setMessage({ appearance: 'error', text: r.message || r.status });
    setPreview(r);
  };

  const doSubmit = async () => {
    const r = await run('submitCsv', { csv });
    if (!r) return;
    if (r.status !== 'ok') return setMessage({ appearance: 'error', text: r.message || r.status });
    if (!r.result.ok) return setMessage({ appearance: 'error', text: r.result.message });
    setMessage({ appearance: 'success', text: r.result.unchanged ? 'This file was already submitted.' : `Invoice ${r.result.invoiceNumber} received: ${r.result.lineCount} lines.` });
    onSubmitted();
  };

  const loadDemo = async () => {
    const r = await run('loadDemo');
    if (!r) return;
    if (r.status !== 'ok') return setMessage({ appearance: 'error', text: r.message || r.status });
    setMessage({ appearance: 'success', text: `Demo vendor and SOW loaded (period ending ${r.anchor}). The reporter of this work item is now a contact of the demo vendor.` });
    onSubmitted();
  };

  const insertDemo = async () => {
    const r = await run('demoCsv');
    if (!r) return;
    if (r.status !== 'ok') return setMessage({ appearance: 'error', text: r.message || r.status });
    setCsv(r.csv);
    setPreview(null);
  };

  return (
    <Stack space="space.150">
      <Heading size="small">No invoice on this request</Heading>
      <Text>
        {data.reporterVendor
          ? `Paste the invoice CSV from ${data.reporterVendor.name}. Each line is checked against the work in Jira.`
          : 'The reporter of this work item is not a contact of any vendor yet, so an invoice pasted here cannot be attributed.'}
      </Text>
      {data.demo.canLoad && !data.reporterVendor ? (
        <Button onClick={loadDemo} isDisabled={busy}>
          Load demo vendor and SOW
        </Button>
      ) : null}
      <Label labelFor="sr-csv">Invoice CSV</Label>
      <TextArea
        id="sr-csv"
        placeholder={TEMPLATE_HEADER}
        value={csv}
        onChange={(e) => {
          setCsv(e.target.value);
          setPreview(null);
        }}
        minimumRows={6}
        resize="vertical"
        isMonospaced
      />
      <ButtonGroup>
        <Button onClick={doPreview} isDisabled={busy || !csv || !data.reporterVendor}>
          Preview
        </Button>
        <Button appearance="primary" onClick={doSubmit} isDisabled={busy || !csv || !data.reporterVendor}>
          Submit invoice
        </Button>
        {data.demo.loaded && data.reporterVendor ? (
          <Button appearance="subtle" onClick={insertDemo} isDisabled={busy}>
            Insert demo invoice
          </Button>
        ) : null}
      </ButtonGroup>
      {busy ? <Spinner label="Working" /> : null}
      {message ? <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage> : null}
      {preview ? (
        <SectionMessage appearance={preview.header ? 'information' : 'error'} title={preview.header ? `Invoice ${preview.header.invoiceNumber}` : 'The file cannot be read'}>
          <Stack space="space.050">
            {preview.header ? (
              <Text>
                {preview.lineCount} lines, {preview.invoiced.text}, period {preview.header.periodStart} to {preview.header.periodEnd}
              </Text>
            ) : null}
            {preview.warnings.map((w, i) => (
              <Text key={i} size="small">
                {w.message}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}
      {preview ? <SkippedRows skipped={preview.skipped} /> : null}
      <Text size="small" color="color.text.subtle">
        Template columns:
      </Text>
      <CodeBlock language="text" text={TEMPLATE_HEADER} />
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await invoke('getPanel');
      setData(r);
      setError(null);
    } catch (e) {
      setError(String(e && e.message ? e.message : e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Poll while storage is being prepared or the match runs (1.5 s), as section 6 says.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const st = data && data.status === 'ok' && data.invoice ? data.invoice.state : null;
    const waiting = (data && data.status === 'preparing') || st === 'RECEIVED' || st === 'MATCHING';
    if (waiting) timer.current = setTimeout(load, data.status === 'preparing' ? 3000 : 1500);
    return () => timer.current && clearTimeout(timer.current);
  }, [data, load]);

  const retry = async () => {
    await invoke('retryMatch');
    load();
  };

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  /** Calls a resolver, shows its outcome as a message, reloads. `describe(result, full)` builds the text. */
  const run = async (fn, payload, describe, refusalIsWarning) => {
    setBusy(true);
    setNotice(null);
    let r = null;
    try {
      r = await invoke(fn, payload);
    } catch (e) {
      setNotice({ appearance: 'error', text: `The request failed: ${String(e && e.message ? e.message : e)}` });
    }
    setBusy(false);
    if (r) {
      if (r.status !== 'ok') setNotice({ appearance: 'error', text: r.message || r.status });
      else {
        const res = r.result || { ok: true };
        setNotice({ appearance: res.ok ? 'success' : refusalIsWarning ? 'warning' : 'error', text: describe ? describe(res, r) : res.ok ? 'Done.' : res.message });
      }
    }
    await load();
    return r;
  };
  /**
   * "Re-check against Jira" and "Close three critical bugs". Jira's search index can lag a transition by a minute,
   * so when nothing changed while a milestone line is still unmet, the panel says it is waiting and re-checks every
   * 5 s for up to 90 s, stopping as soon as a line changes. Each call is a short resolver call.
   */
  const runRecheck = async (fn, describe) => {
    setBusy(true);
    setNotice(null);
    let r = null;
    try {
      r = await invoke(fn);
      let changed = r && r.status === 'ok' && r.result && r.result.ok ? r.result.changed || 0 : 0;
      let pending = !!(r && r.status === 'ok' && r.result && r.result.ok && r.milestonePending);
      let waited = false;
      const t0 = Date.now();
      while (r && r.status === 'ok' && r.result && r.result.ok && changed === 0 && pending && Date.now() - t0 < 90000) {
        waited = true;
        setNotice({ appearance: 'information', text: "Waiting for Jira's search to catch up…" });
        await new Promise((resolve) => setTimeout(resolve, 5000));
        const again = await invoke('recheck');
        if (!again || again.status !== 'ok' || !again.result || !again.result.ok) break;
        changed = again.result.changed || 0;
        pending = !!again.milestonePending;
      }
      if (r && r.status === 'ok' && r.result && r.result.ok) r = { ...r, result: { ...r.result, changed }, waitedOut: waited && changed === 0 && pending };
    } catch (e) {
      setNotice({ appearance: 'error', text: `The request failed: ${String(e && e.message ? e.message : e)}` });
    }
    setBusy(false);
    if (r) {
      if (r.status !== 'ok') setNotice({ appearance: 'error', text: r.message || r.status });
      else {
        const res = r.result || { ok: true };
        const late = r.waitedOut ? ' Jira\'s search has not caught up yet; press "Re-check against Jira" again in a minute.' : '';
        setNotice({ appearance: res.ok ? 'success' : 'error', text: `${describe(res, r)}${late}` });
      }
    }
    await load();
    return r;
  };
  const lineAction = async (a) => {
    setOpen(null);
    if (a.demo === 'contest') return run('demoVendorContest', { lineId: a.lineId }, (r) => (r.ok ? 'The vendor contested the line (simulated). Uphold or reject it from the line.' : r.message));
    const done = { CONCEDE: 'Line conceded: it will be paid with the next release.', DISMISS_FAIR_PAY: 'Fair-Pay item dismissed.', UPHOLD: 'Contest upheld: the vendor is paid for this line.', REJECT: 'Contest rejected: the line can be short-paid.' };
    return run('lineAction', a, (r) => (r.ok ? done[a.action] : r.message));
  };
  const answer = (b, ans) =>
    run('answerBlocker', { invoiceId: b.invoiceId, lineId: b.lineId, answer: ans }, (r) => (r.ok ? `Answered ${b.invoiceNumber} line ${b.lineNo}: ${ans === 'UPHOLD' ? 'upheld' : 'rejected'}.` : r.message));

  if (error) {
    return (
      <SectionMessage appearance="error" title="The panel could not load">
        <Stack space="space.100">
          <Text>{error}</Text>
          <Button onClick={load}>Retry</Button>
        </Stack>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading the receipt" />;
  if (data.status === 'preparing') {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Preparing storage" />
        <Text>Preparing storage for Service Receipt. This takes a few seconds after install.</Text>
      </Inline>
    );
  }
  if (data.status !== 'ok') {
    return (
      <SectionMessage appearance={data.status === 'forbidden' ? 'warning' : 'error'}>
        <Stack space="space.100">
          <Text>{data.message}</Text>
          <Button onClick={load}>Retry</Button>
        </Stack>
      </SectionMessage>
    );
  }
  if (!data.invoice) return <CsvPaste data={data} onSubmitted={load} />;

  const inv = data.invoice;
  const matching = inv.state === 'RECEIVED' || inv.state === 'MATCHING';
  return (
    <Stack space="space.200">
      <ReceiptHeader invoice={inv} />
      {matching ? (
        <Stack space="space.050">
          <Text>
            Checking line {Math.min(inv.linesDone + 1, inv.linesTotal)} of {inv.linesTotal} against the work in Jira
          </Text>
          <ProgressBar value={inv.linesTotal ? inv.linesDone / inv.linesTotal : 0} ariaLabel="Match progress" />
        </Stack>
      ) : null}
      {inv.state === 'MATCH_FAILED' ? (
        <SectionMessage appearance="error" title="The match did not finish">
          <Stack space="space.100">
            <Text>Jira evidence could not be read for every line. Nothing was paid or flagged by the failed run.</Text>
            <Button onClick={retry}>Retry the match</Button>
          </Stack>
        </SectionMessage>
      ) : null}
      {inv.state === 'BLOCKED_ARREARS' ? (
        <SectionMessage appearance="warning" title="Held until the vendor answers earlier flags">
          <Text>This invoice is stored and will be matched once the vendor has answered the flagged lines of earlier invoices.</Text>
        </SectionMessage>
      ) : null}
      <SkippedRows skipped={inv.skipped} />
      {inv.state === 'IN_REVIEW' ? <BuyerOwes items={inv.buyerOwes} vendorName={inv.vendorName} onAnswer={answer} busy={busy} /> : null}
      {inv.state === 'IN_REVIEW' ? <ActionBar inv={inv} busy={busy} run={run} runRecheck={runRecheck} /> : null}
      {inv.state === 'CLOSED' ? (
        <SectionMessage appearance="success" title="Invoice closed">
          <Text>Paid {inv.totals.released.text}, credited {inv.totals.credited.text}. Every line has an answer.</Text>
        </SectionMessage>
      ) : null}
      {busy ? <Spinner size="small" label="Working" /> : null}
      {notice ? <SectionMessage appearance={notice.appearance}><Text>{notice.text}</Text></SectionMessage> : null}
      <LineTable lines={inv.lines} onOpen={setOpen} />
      {inv.state === 'IN_REVIEW' && data.demo.mode ? <DemoControls inv={inv} busy={busy} runRecheck={runRecheck} /> : null}
      <ModalTransition>{open ? <LineDetail line={open} demoMode={data.demo.mode} onAction={lineAction} onClose={() => setOpen(null)} /> : null}</ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
