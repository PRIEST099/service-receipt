# Privacy policy: Service Receipt

Last updated: 4 December 2026

This policy covers **Service Receipt**, an Atlassian Forge app built for Codegeist 2026 by an independent developer: vendor invoice checking in Jira and Jira Service Management.

## Where your data lives

The app runs entirely on Atlassian Forge ("Runs on Atlassian"). It calls **no outside service**: no servers of our own, no analytics, no tracking, no cookies, no third-party AI. Everything it stores is kept in Atlassian's Forge storage (Forge SQL and the key-value store) for the Atlassian site it is installed on, or in that site's Atlassian Teamwork Graph. We, the developer, have no access to it.

## What the app stores

- The invoices submitted on a Jira Service Management request: invoice lines (work description, ticket, hours, amounts), the app's findings for each line, and what happened to it (released, credited, contested).
- **Atlassian account IDs** of the people who act on an invoice (for example who released a payment or answered a contest), kept in the invoice's audit trail, and of the request's reporter and the people who acted on it, as the only people allowed to see the invoice's receipt in the Teamwork Graph.
- People's display names as they appear in Jira worklogs, when the demo data matches work by name.
- If an organization admin connects the "Service Receipt receipts" connector: one Teamwork Graph Document per invoice with the invoice number, period, status and open questions (no amounts, no names), visible only to the account IDs above. It is deleted when its Jira request is deleted.

## How long it is kept

Data stays in the site's Forge storage while the app is installed. When a site admin uninstalls an app, Atlassian removes its Forge storage according to Atlassian's Forge data retention rules, and the app's Teamwork Graph Documents go with its connector.

## Closed Atlassian accounts

The app does not yet use Atlassian's personal data reporting API, so it does not automatically remove the account ID of a closed Atlassian account from audit trails. A site admin can ask us to help remove it (contact below), or uninstall the app to remove all of its data.

## Who can see what

Only people who can use the app on that Atlassian site, within the permissions Jira and Confluence give them. Teamwork Graph Documents are visible only to the account IDs listed on each Document, re-checked against Jira before each update.

## Contact

Questions or requests: ahadic044@gmail.com
