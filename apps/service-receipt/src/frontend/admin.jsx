// Service Receipt admin page (UI Kit), M3: "Set up demo" with a live checklist, then the demo control
// "Vendor submits the November invoice", the Teamwork Graph connector, and "Try it on your own project"
// (the own-data check, DECISIONS.md OWN-1). Loading, error and empty states on every path.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Label, Link, List, ListItem, Lozenge, ProgressBar, SectionMessage, Spinner, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';

const STEP_LOZENGE = { done: 'success', running: 'inprogress', pending: 'default', failed: 'removed' };
const STEP_LABEL = { done: 'Done', running: 'Running', pending: 'Waiting', failed: 'Failed' };

async function call(name, payload) {
  try {
    return await invoke(name, payload);
  } catch (e) {
    return { status: 'error', message: `The request did not complete: ${e && e.message ? e.message : String(e)}` };
  }
}

const SeedChecklist = ({ seed }) => {
  const done = seed.steps.filter((s) => s.state === 'done').length;
  return (
    <Stack space="space.100">
      <ProgressBar value={done / seed.steps.length} ariaLabel={`${done} of ${seed.steps.length} steps done`} appearance={seed.error ? 'default' : 'success'} />
      {seed.steps.map((s) => (
        <Inline key={s.key} space="space.100" alignBlock="center">
          <Lozenge appearance={STEP_LOZENGE[s.state]}>{STEP_LABEL[s.state]}</Lozenge>
          <Text>{s.label}</Text>
          {s.key === 'worklogs' && s.state !== 'pending' && seed.progress.worklogs ? <Text color="color.text.subtle">({seed.progress.worklogs} logged)</Text> : null}
        </Inline>
      ))}
    </Stack>
  );
};

const INDEX_LABEL = { INDEXED: ['Indexed', 'success'], NOT_INDEXED: ['Not indexed yet', 'inprogress'], UNKNOWN: ['Index status unknown', 'default'] };

/** Teamwork Graph connector: connection, pushed receipts and their index status, and "Push receipts now". */
const GraphSection = () => {
  const [g, setG] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const load = useCallback(async () => setG(await call('graphStatus')), []);
  useEffect(() => {
    load();
  }, [load]);
  const push = async () => {
    setBusy(true);
    setNote(null);
    const r = await call('pushReceipts');
    setBusy(false);
    if (r.status !== 'ok') return setNote({ appearance: 'error', text: r.message });
    const written = r.results.filter((x) => x && x.ok).map((x) => x.invoiceNumber);
    const history = r.results.filter((x) => x && x.skipped === 'no invoice on a Jira request').map((x) => x.invoiceNumber);
    const failed = r.results.filter((x) => x && !x.ok && x.skipped !== 'no invoice on a Jira request').map((x) => `${x.invoiceNumber} (${x.skipped ?? x.message ?? 'not accepted'})`);
    const parts = [written.length ? `Written to the Teamwork Graph: ${written.join(', ')}.` : 'Nothing was written to the Teamwork Graph.'];
    if (history.length) parts.push(`Not written (no Jira request, seeded as payment history): ${history.join(', ')}.`);
    if (failed.length) parts.push(`Not written: ${failed.join('; ')}.`);
    setNote({ appearance: failed.length || !written.length ? 'warning' : 'success', text: parts.join(' ') });
    load();
  };
  if (!g) return <Spinner size="small" label="Checking the Teamwork Graph" />;
  if (g.status !== 'ok') return <Text color="color.text.danger">{g.message}</Text>;
  if (!g.enabled) return null;
  return (
    <Box>
      <Stack space="space.150">
        <Heading size="small">3. Teamwork Graph</Heading>
        {g.connected ? (
          <Text>
            Each receipt is written to the Teamwork Graph as a Document linked to its Jira request and every billed ticket, so Rovo Search and Chat can find it.
            The Document carries the invoice number, period, status and the open questions, never amounts or people's names. Fair-Pay can also look around a
            flagged ticket in the graph for the billed person's comments and pull requests.
          </Text>
        ) : (
          <Text>
            Once an organization admin connects it, each receipt is written to the Teamwork Graph as a Document linked to its Jira request and every billed
            ticket, so Rovo Search and Chat can find it. Until then nothing is written to the graph. The Document carries the invoice number, period, status and
            the open questions, never amounts or people's names. Fair-Pay can already look around a flagged ticket in the graph for the billed person's comments
            and pull requests: that read does not need the connection.
          </Text>
        )}
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={g.connected ? 'success' : 'moved'}>{g.connected ? 'Connected' : 'Not connected'}</Lozenge>
          {g.connected ? null : (
            <Text>
              An organization admin connects it once: Atlassian Administration, Connectors, Add connector, "Service Receipt receipts" (under Other), Next, give it a name, Connect.
            </Text>
          )}
        </Inline>
        {g.receipts.map((r) => (
          <Inline key={r.invoiceNumber} space="space.100" alignBlock="center" shouldWrap>
            <Text weight="bold">{r.invoiceNumber}</Text>
            {r.push ? (
              <>
                <Lozenge appearance={r.push.ok ? 'success' : 'removed'}>{r.push.ok ? 'Pushed' : 'Refused'}</Lozenge>
                {r.index ? <Lozenge appearance={(INDEX_LABEL[r.index] || ['', 'default'])[1]}>{(INDEX_LABEL[r.index] || [r.index])[0]}</Lozenge> : null}
                <Text size="small" color="color.text.subtle">
                  {r.push.requestKey}, {r.push.pushedAt.slice(0, 16).replace('T', ' ')} UTC{r.push.ok ? '' : `: ${r.push.message}`}
                </Text>
              </>
            ) : (
              <Text color="color.text.subtle">{r.onRequest === false ? 'No Jira request (seeded payment history), so no receipt Document' : 'Not pushed yet'}</Text>
            )}
          </Inline>
        ))}
        <Inline space="space.100" alignBlock="center">
          <Button isDisabled={busy || !g.connected} onClick={push}>
            Push receipts now
          </Button>
          <Button appearance="subtle" isDisabled={busy} onClick={load}>
            Refresh
          </Button>
          {busy ? <Spinner size="small" label="Pushing" /> : null}
        </Inline>
        {note ? <SectionMessage appearance={note.appearance}><Text>{note.text}</Text></SectionMessage> : null}
      </Stack>
    </Box>
  );
};

const STATE_LOZENGE = { CLEAN: 'success', FLAGGED: 'removed', PENDING: 'default', CONTESTED: 'moved', REJECTED: 'removed', SETTLED: 'information' };

/** "Try it on your own project": the engine on this site's real worklogs, matched by account (OWN-1). */
const OwnDataSection = () => {
  const [s, setS] = useState(null);
  const [projectKey, setProjectKey] = useState('');
  const [days, setDays] = useState('30');
  const [rate, setRate] = useState('100');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const timer = useRef(null);
  const load = useCallback(async () => setS(await call('ownDataStatus')), []);
  useEffect(() => {
    load();
  }, [load]);
  const sum = s && s.status === 'ok' ? s.summary : null;
  const matching = sum && (sum.state === 'RECEIVED' || sum.state === 'MATCHING');
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (matching) timer.current = setTimeout(load, 2000);
    return () => timer.current && clearTimeout(timer.current);
  }, [s, matching, load]);

  const start = async () => {
    setBusy(true);
    setNote(null);
    const r = await call('startOwnData', { projectKey, days, rate });
    setBusy(false);
    if (r.status !== 'ok') return setNote({ appearance: r.status === 'empty' ? 'warning' : 'error', text: r.message });
    setS({ status: 'ok', enabled: true, summary: r.summary });
  };
  const clear = async () => {
    setBusy(true);
    setNote(null);
    const r = await call('clearOwnData');
    setBusy(false);
    if (r.status !== 'ok') return setNote({ appearance: 'error', text: r.message });
    setNote({ appearance: 'success', text: 'The own-data check was cleared. The demo was not touched.' });
    load();
  };

  if (!s) return <Spinner size="small" label="Loading the own-data check" />;
  if (s.status !== 'ok') return <Text color="color.text.danger">{s.message}</Text>;
  if (!s.enabled) return null;
  const m = sum ? sum.meta : null;
  return (
    <Box>
      <Stack space="space.150">
        <Heading size="small">Try it on your own project</Heading>
        <Text>
          Builds an invoice from one of your projects' worklogs (one line per person per ticket, at one hourly rate) and checks it with the same rules against
          the same Jira evidence. People are matched by their Atlassian account, never by name. Nothing is written to Jira, and the demo is not touched.
          It reads at most 300 worklogs. Because the invoice is drafted from the same worklogs, the contract rules pass by construction: this shows the engine
          and the attribution on your own data, not an audit of your team.
        </Text>
        <Inline space="space.200" alignBlock="end" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="sr-own-project">Project key</Label>
            <Textfield id="sr-own-project" name="projectKey" placeholder="CHK" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="sr-own-days">Last N days</Label>
            <Textfield id="sr-own-days" name="days" type="number" value={days} onChange={(e) => setDays(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="sr-own-rate">Hourly rate (USD)</Label>
            <Textfield id="sr-own-rate" name="rate" value={rate} onChange={(e) => setRate(e.target.value)} />
          </Stack>
          <Button appearance="primary" isDisabled={busy || !projectKey.trim()} onClick={start}>
            Check an invoice from these worklogs
          </Button>
          {sum ? (
            <Button appearance="subtle" isDisabled={busy} onClick={clear}>
              Clear own-data check
            </Button>
          ) : null}
          {busy ? <Spinner size="small" label="Reading worklogs" /> : null}
        </Inline>
        {note ? <SectionMessage appearance={note.appearance}><Text>{note.text}</Text></SectionMessage> : null}
        {sum ? (
          <Stack space="space.100">
            <Text weight="bold">
              Invoice {m.invoiceNumber}: {m.projectKey}, {m.period.start} to {m.period.end}
            </Text>
            <Text size="small" color="color.text.subtle">
              Read {m.worklogsRead} worklog(s) on {m.issuesRead} work item(s) by {m.people.length} people
              {m.capped ? ` (stopped early: ${m.capped})` : ''}
              {m.linesLeftOut ? `; ${m.linesLeftOut} person-ticket pair(s) beyond the 200-line limit were left out` : ''}.
              People: {m.people.map((p) => `${p.displayName} (${p.worklogs})`).join(', ')}.
            </Text>
            {matching ? (
              <Inline space="space.100" alignBlock="center">
                <Spinner size="small" label="Checking" />
                <Text>
                  Checking against Jira: {sum.linesDone} of {sum.linesTotal} lines.
                </Text>
              </Inline>
            ) : (
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Text>
                  {sum.linesTotal} lines, {sum.invoiced} invoiced, {sum.disputed} disputed.
                </Text>
                {Object.entries(sum.counts)
                  .filter(([, n]) => n > 0)
                  .map(([k, n]) => (
                    <Lozenge key={k} appearance={STATE_LOZENGE[k] || 'default'}>{`${k} ${n}`}</Lozenge>
                  ))}
              </Inline>
            )}
            {sum.state === 'MATCH_FAILED' ? <Text color="color.text.danger">The check against Jira failed. Run it again.</Text> : null}
            {sum.flagged.map((f) => (
              <Stack key={f.lineNo} space="space.050">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance="removed">Flagged</Lozenge>
                  <Text weight="bold">Line {f.lineNo}</Text>
                  <Text>{f.person}</Text>
                  {f.ticketKey ? <Link href={`/browse/${f.ticketKey}`}>{f.ticketKey}</Link> : null}
                  <Text color="color.text.subtle">{f.amount}, {f.disputed} disputed</Text>
                </Inline>
                {f.reasons.map((r, i) => (
                  <Text key={i} size="small">{r}</Text>
                ))}
              </Stack>
            ))}
            {!matching && sum.cleanSamples.length ? (
              <Stack space="space.050">
                <Text weight="bold">How clean lines were attributed (first {sum.cleanSamples.length}):</Text>
                {sum.cleanSamples.map((c) => (
                  <Inline key={c.lineNo} space="space.100" alignBlock="center" shouldWrap>
                    <Text size="small">Line {c.lineNo}</Text>
                    {c.ticketKey ? <Link href={`/browse/${c.ticketKey}`}>{c.ticketKey}</Link> : null}
                    <Text size="small">{c.why}</Text>
                  </Inline>
                ))}
              </Stack>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const timer = useRef(null);

  const load = useCallback(async () => {
    setData(await call('getAdmin'));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const running = data && data.status === 'ok' && data.seed && !data.seed.done && !data.seed.error;
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (running || (data && data.status === 'preparing')) timer.current = setTimeout(load, 3000);
    return () => timer.current && clearTimeout(timer.current);
  }, [data, running, load]);

  const start = async () => {
    setBusy(true);
    setMessage(null);
    const r = await call('startSeed');
    setBusy(false);
    if (r.status !== 'ok') setMessage({ appearance: 'error', text: r.message });
    load();
  };

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    const r = await call('vendorSubmits');
    setBusy(false);
    if (r.status !== 'ok') return setMessage({ appearance: 'error', text: r.message });
    if (r.result && r.result.ok === false) return setMessage({ appearance: 'error', text: r.result.message });
    setMessage({ appearance: 'success', text: r.existing ? `The demo invoice is already on ${r.issueKey}.` : `Request ${r.issueKey} created. Its 34 lines are being checked against the work in Jira now.` });
    load();
  };

  const replay = async () => {
    setBusy(true);
    setMessage(null);
    const r = await call('replayDemo');
    setBusy(false);
    if (r.status !== 'ok') return setMessage({ appearance: 'error', text: r.message });
    setMessage({ appearance: 'success', text: `The demo is back at the start${r.reopened && r.reopened.length ? ` (reopened ${r.reopened.join(', ')})` : ''}. Press "Vendor submits the November invoice" to run it again.` });
    load();
  };

  if (!data) return <Spinner label="Loading Service Receipt" />;
  if (data.status === 'preparing') return <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Preparing" /><Text>{data.message}</Text></Inline>;
  if (data.status !== 'ok') {
    return (
      <SectionMessage appearance={data.status === 'forbidden' ? 'warning' : 'error'}>
        <Stack space="space.100">
          <Text>{data.message}</Text>
          <Button onClick={load}>Try again</Button>
        </Stack>
      </SectionMessage>
    );
  }

  const seed = data.seed;
  const requestKey = data.demoRequestKey;
  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="medium">Service Receipt</Heading>
        <Text>
          Service Receipt checks every line of a vendor's invoice against the work that vendor actually left in Jira. Clean lines are paid the same day.
          Lines with a problem go back to the vendor, and before you cut anything it shows the evidence for the vendor's side. Jira itself refuses to close an
          invoice, or to approve a short-pay, while either side still owes the other an answer.
        </Text>
      </Stack>

      <Box>
        <Stack space="space.150">
          <Heading size="small">1. Set up the demo</Heading>
          <Text>
            Creates two small projects on this site and fills them: a service project where the vendor's invoices arrive, and a "Checkout" software project
            with 55 issues (epics, tickets and bugs), the vendor team's logged work, and eight open critical bugs. No people are created and nobody is emailed.
          </Text>
          {seed ? <SeedChecklist seed={seed} /> : null}
          {seed && seed.error ? (
            <SectionMessage appearance="error" title="A step stopped">
              <Text>{seed.error.message}</Text>
              <Text>Nothing that finished is repeated when you continue.</Text>
            </SectionMessage>
          ) : null}
          {!seed || !seed.done ? (
            <Inline space="space.100" alignBlock="center">
              <Button appearance="primary" isDisabled={busy || running} onClick={start}>
                {!seed ? 'Set up demo' : seed.error ? 'Continue setup' : 'Setting up'}
              </Button>
              {running ? <Spinner size="small" label="Setting up" /> : null}
            </Inline>
          ) : (
            <SectionMessage appearance="success" title="The demo is ready">
              <Text>
                Invoices arrive in {seed.invoiceProject.key}; the vendor's work is in {seed.checkoutProject.key} ({seed.counts ? `${seed.counts.issues} issues, ${seed.counts.worklogs} worklogs` : 'seeded'}).
              </Text>
            </SectionMessage>
          )}
        </Stack>
      </Box>

      {seed && seed.done ? (
        <Box>
          <Stack space="space.150">
            <Heading size="small">2. The vendor submits an invoice</Heading>
            <Text>Brightline Digital sends its November invoice: 34 lines, $86,400. This opens a request in {seed.invoiceProject.key} with you as the reporter.</Text>
            <Inline space="space.100" alignBlock="center">
              <Button appearance="primary" isDisabled={busy} onClick={submit}>
                {requestKey ? 'Show the demo invoice' : 'Vendor submits the November invoice'}
              </Button>
              {requestKey ? <Link href={`/browse/${requestKey}`}>Open {requestKey}</Link> : null}
              {requestKey ? (
                <Button appearance="subtle" isDisabled={busy} onClick={replay}>
                  Replay the demo from the start
                </Button>
              ) : null}
            </Inline>
            <Text weight="bold">Then, on the request:</Text>
            <List type="ordered">
              <ListItem>Watch 30 lines turn clean and 4 get flagged.</ListItem>
              <ListItem>Release undisputed: $77,280 is paid the same day.</ListItem>
              <ListItem>Open line 17: it was already paid on the October invoice.</ListItem>
              <ListItem>Close three critical bugs (demo control): line 34's milestone becomes payable.</ListItem>
              <ListItem>Approve the short-pay: Jira refuses, because you still owe the vendor an answer on October.</ListItem>
              <ListItem>Answer it, review Fair-Pay on line 9, let the vendor win line 30, then short-pay, release and close.</ListItem>
            </List>
          </Stack>
        </Box>
      ) : null}

      {message ? <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage> : null}
      {seed && seed.done ? <GraphSection /> : null}
      <OwnDataSection />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
