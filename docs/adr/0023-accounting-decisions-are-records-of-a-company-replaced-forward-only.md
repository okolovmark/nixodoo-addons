---
state: accepted
date: 2026-12-22
modules: [account_decision, project_ai_driven]
areas: [odoo]
---
# Accounting decisions are records of a company, replaced forward only

Status: accepted (2026-12-22)

How a company books a case is often settled in a chat or a call: which account a cost goes to, which entry is not needed. The answer is lost to the next accountant, and an agent that prepares or checks entries cannot read it. A decision record of a project (ADR 0021) does not fit: it belongs to a project and not to a company, a Project Administrator accepts it and not the head of accounting, and accountants often have no project rights.

From `account_decision` 16.0.1.0.0 an accounting decision is a record of `account.decision` (UI "Accounting Decisions"), a `mail.thread` of its company: key, title, company, status, question, current practice, decision, who decided, the decision date, the start date, the last day, the accounts, an example entry and the tasks. `body_markdown` is a stored Markdown copy of the whole decision, made by `project_ai_driven`'s converter, for readers outside Odoo. Those readers rely on the field names `key`, `name`, `company_id`, `state`, `question`, `current_practice`, `decision`, `body_markdown`, `decided_by_id`, `date_decided`, `date_start`, `date_end`, `account_ids`, `replaced_by_id`, `replaces_ids` and `write_date`, and on the status values `open`, `decided` and `replaced`: they are a contract, changed only together with them.

Rejected: decision records with a title prefix. The company, the dates and the accounts would be text that nobody can filter by or check, and the project rules would decide who reads an accounting matter.

**An open question states the current practice.** An open question cannot be saved without it. Until somebody decides, the current practice holds, and a reader sees that the matter is open and what is done meanwhile. A question without it would leave a reader to guess.

**One company each.** A decision that holds in two companies is two records: their charts, start dates and later changes differ. The company rule applies, and a decided record never changes its company.

**The decider is a contact, not a user.** An outside adviser or a director may decide without a login. An Adviser (Billing Administrator) records the decision and names the decider.

**Status moves forward only.** Open Question to Decided, Decided to Replaced. A matter decided before it was recorded is filed as Decided at once. An Adviser may still correct the wording and the accounts of a decided record; its company, decider and dates are fixed. A replaced record is final. Only an open question is deleted.

**Replacing sets the last day.** The new decision names its start date, and the old one is valid until the day before. When the new one starts earlier than the old one did, the last day of each older decision of the chain that ends on or after that start moves to the day before it. It only moves earlier. A decision replaced from its own start date or before never applied, and says so. So one decision at most of a chain holds on any date.

Rejected: refusing a replacement that starts before the last day of an older decision. A correction that reaches back is a real case, and the user would have to change closed records by hand, which nobody may do.

**Every change is in the chatter**, in every status, with the value before and after. Core 16 tracks no HTML and no many2many field, so the module posts these notes itself. The linked tasks are the exception: the note says only that they changed, since a reader of the decision may have no right to read them.

**Reading is asked for, not assumed.** An accountant asks named users to read a decision, and each gets a To Read activity that only they can mark as done. A user who cannot open the decision is refused with the reason. The decision holds from its start date, whoever has read it.

Rejected: a confirmation by the readers before a decision holds. The books cannot wait for the last reader.

| | Read, comment | Add and edit an open question, ask to read | Decide, replace, correct, delete an open question |
|---|---|---|---|
| Billing, read-only accounting | yes | no | no |
| Accountant | yes | yes | no |
| Adviser (Billing Administrator) | yes | yes | yes |

These are the groups of `account`; the module adds none. Users without accounting rights read nothing, and the tasks of a decision show to project users only.

**Consequences.**

- A key (`ACD-12`) comes from one sequence for all companies, so a user of one company sees gaps in the numbers.
- The module needs `project_ai_driven`, for the Markdown converter and the tasks.
- A contact, account or entry named by a decision cannot be deleted while the decision exists.

Reversal cost: uninstall the module; the decisions, their chatter and their links go with it.
