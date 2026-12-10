---
state: accepted
date: 2026-11-18
areas: [odoo]
---
# A task brief computed for the reader, in Markdown

Status: accepted (2026-11-18), amended (2026-11-20: ids, spans and list numbers read as the editor writes them; a rowspan fills the rows its row group has; a list right after one of its kind takes the other marker)

An agent that works a task through a connector needs the whole task: its attributes, related tasks, pull requests, texts, question rows, checklist, test cases, sessions, notes and attachments. Over RPC that is a read of the task, a read per kind of line and a search each for its notes and its attachments, and the texts come as Html with the markup of the editor.

**One computed field gives the whole task in one read.** From 16.0.2.14.0 `project.task` has `brief`, a Text field in Markdown, computed and not stored. One `read([id], ["brief"])` returns the header, the related tasks, the pull requests, the description, the question rows, the solution, the checklist, the test cases, the sessions, the last 10 internal notes and the attachments, in that order. Only the notes are cut. Question rows, checklist items, test cases and attachments carry their ids, so that a tool can act on them. The Html texts become Markdown through a converter of the module (`html_to_markdown`), which keeps headings, lists, tables, links and code and leaves no markup.

**It is computed as the reader.** The compute runs in the reader's environment. A reader who cannot read the task gets the access error a read gives. The lines, related tasks, notes and attachments the reader may not read, under access rights, record rules and the companies of the context, are left out, and so are the fields whose groups the reader lacks. Names and selection values follow the language of the context. The cache is keyed on the user, the companies and the language (`depends_context`).

**Attachments are pointers, and urls lose their tokens.** An image or a link that names an attachment of this database (its id written as the editor writes it, at most ten ASCII digits) becomes `![image: <name>](attachment <id>)` or `[file: <name>](attachment <id>)`: the agent reads the file it needs under its own rights, and the brief carries no image data. An inline `data:` image a save has not moved yet (ADR 0011) is a placeholder. The url of a link or an image loses its user and password and its parameters named like a token: an attachment link carries an access token that hands the file to whoever holds it (ADR 0011), and a brief is text an agent may copy into a log, a pull request or a transcript. A url standing as a word in text or code gets the same treatment on a best-effort basis; the help of the field names the forms that may keep a token. User text that would open a Markdown block is escaped, so a task's text cannot forge a section of the brief.

**A read that names no fields leaves it out.** `check_field_access_rights` drops `brief` from a read without a field list, so `read()` or `search_read()` without fields computes no brief. It is dropped there and not in `read`: project's `read` refuses a portal user an explicit field list that it lets through as `None`. The field is not exportable and is on no view.

Rejected:

- A stored field refreshed on write. The brief depends on the task, its lines, its notes, its attachments and the names of other records (stages, users, projects): every change to any of them would rewrite it, and what lies outside its dependencies would leave it stale. One stored text is the same for every reader, so it would hold lines, notes and fields that some of its readers may not read, and a read of it would go around their access. It would also be in one language.
- A controller (an HTTP route). A tool on the external API calls model methods, which a route is not; a route is another entry point with its own authentication and its own access checks, which a field computed in the reader's environment takes from the read.
- A report. Its render methods are private in 16.0, so RPC cannot call them, and a QWeb report renders HTML or PDF for a person, not text for an agent.

**Consequences.**

- A brief is computed per read and per task: a read of many tasks naming `brief` costs one brief each. Nothing is stored or written.
- A client asks for the brief by name; a read without a field list does not return it.
- Two readers of one task may get different briefs.
- Tokens and credentials are removed from urls on a best-effort basis in plain text and code: a url split by markup, or holding a brace, `<`, `>`, or a bracket or a quote in its query, may keep its token, and a token written loose outside a url stays.
- 2026-11-20: a list that directly follows a list of its kind, in the text or inside one item, takes the other marker (`+` after `-`, `)` after `.`), as CommonMark makes one list of two adjacent lists with the same marker. Two lists of the text stay two. The marker of the list before is read from its last line at its least indentation, its own items, not from its first line, which is that of a nested list where its first item is an editor's nested item (`oe-nested`), as the 16.0 editor nests a list. Not `*`: an item `**` would be a thematic break.
- Numbers a text gives are read as the editor writes them, so that no text of thousands of digits makes a read fail (Python refuses an int of over 4300 digits since its September 2022 releases, 3.10.7 among them): a colspan of ten digits or more, leading zeros aside, spans the most a table allows, and a list number has nine digits at most. A line numbered with ten digits or more is no list item, as in CommonMark: it neither joins a paragraph to an item nor switches the marker of a list after it. A rowspan is not capped (2026-11-20; before, at 100 rows like a colspan): it fills only the rows of its row group (`thead`, `tbody`, `tfoot`, or a run of rows outside them, which a caption ends too), as a browser shows it, `rowspan="0"` to the end of that group, and one of ten digits or more runs to the last of them. A url with a longer id stays a url.
- The header shows fields other modules declare (`key`, `planned_date_start` and `planned_date_end`, `effective_hours`, `uat_user_ids`) where the model has them.

Reversal cost: drop the field and the converter. Nothing is stored, so nothing is migrated; a tool that reads `brief` goes back to reading the task and its lines.
