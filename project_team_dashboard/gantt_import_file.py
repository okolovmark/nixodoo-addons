import base64
import binascii
import io
import logging
import re
from collections import Counter
from datetime import date
from zipfile import BadZipFile, ZipFile

import openpyxl
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.utils.datetime import from_excel

_logger = logging.getLogger(__name__)

IMPORT_MAX_TASKS = 2000
IMPORT_MAX_BYTES = 10 * 1024 * 1024
# A small file can unpack to one that fills the memory.
IMPORT_MAX_UNPACKED_BYTES = 100 * 1024 * 1024
# Empty rows count too: a file can name any number of them.
IMPORT_MAX_ROWS = 100_000
# The columns of the tasks are the first ones: the columns of the days after them can be thousands.
IMPORT_MAX_COLUMNS = 60
IMPORT_MAX_HEADER_ROW = 200
IMPORT_COLUMN_KEYS = (
    "task",
    "project",
    "parent",
    "priority",
    "assignees",
    "start",
    "end",
    "planned_hours",
    "stage",
    "task_type",
    "tags",
)
DAY_COLUMN_KEYS = ("start", "end")
# What the export shows of a group or of a stage a task was in.
HEADING_COLUMN_KEYS = ("task", *DAY_COLUMN_KEYS)
TASK_ROW_KINDS = ("task", "unscheduled")
MERGED_CELLS = re.compile(rb'<(?:\w+:)?mergeCell\s[^>]*?ref="([A-Z]+\d+:[A-Z]+\d+)"')


class ImportFileError(Exception):
    """The file cannot be read as a whole; its text is for the user."""


class GanttImportFile:
    """The rows of tasks in an Excel file laid out as the Gantt export, and what the export kept of them.

    - rows: [(row number, {column key: text})], without the rows of groups, of the stage history and
      of tasks without a key that nobody changed
    - errors: [(row number, message)] of the rows whose cells cannot be read
    - is_exported: whether the file has the hidden sheet of the export
    - source, source_counts: by task key, the text the export wrote in each cell, and in how many rows
    - ignored_titles: columns among those of the tasks that an import does not know
    """

    def __init__(self, gantt_excel, source_sheet, file_content):
        self.gantt_excel = gantt_excel
        self.env = gantt_excel.env
        self.source_sheet = source_sheet
        self.rows = []
        self.errors = []
        self.is_exported = False
        self.source = {}
        self.source_counts = Counter()
        self.ignored_titles = []
        try:
            self._read(self._decode(file_content))
        except ImportFileError:
            raise
        except Exception:  # noqa: BLE001
            # a damaged file fails anywhere in the zip, the XML or the parser, each with errors of its own
            _logger.info("A Gantt import file cannot be read", exc_info=True)
            raise ImportFileError(self.env._("The file cannot be read. Choose an Excel file (.xlsx).")) from None

    def _decode(self, file_content):
        try:
            content = base64.b64decode(file_content or "", validate=True)
        except (binascii.Error, ValueError, TypeError):
            raise BadZipFile from None
        if len(content) > IMPORT_MAX_BYTES:
            raise ImportFileError(self.env._("The file is larger than 10 MB."))
        with ZipFile(io.BytesIO(content)) as archive:
            if sum(info.file_size for info in archive.infolist()) > IMPORT_MAX_UNPACKED_BYTES:
                raise ImportFileError(self.env._("The file is too large. Split it into smaller files."))
        return content

    def _read(self, content):
        workbook = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        formulas = openpyxl.load_workbook(io.BytesIO(content), read_only=True)
        self.is_exported = self.source_sheet in workbook.sheetnames
        name = next(name for name in workbook.sheetnames if name != self.source_sheet)
        rows = enumerate(self._iter_rows(workbook[name]), start=1)
        columns, header_row = self._find_columns(rows)
        headings, unkeyed_rows, unkeyed_names = self._read_source(workbook, columns)
        formula_rows = enumerate(self._iter_rows(formulas[name]), start=1)
        next(row for row in formula_rows if row[0] == header_row)
        for (number, values), (_number, formula_values) in zip(rows, formula_rows):
            cells = {key: self._cell_text(key, values, index, workbook.epoch) for index, key in columns.items()}
            is_read = self._check_formulas(number, columns, values, formula_values)
            if not any(cells.values()) and is_read:
                continue
            if not cells["key"]:
                heading = self._get_mark(cells, columns, HEADING_COLUMN_KEYS)
                unkeyed_row = self._get_mark(cells, columns, IMPORT_COLUMN_KEYS)
                if headings[heading]:
                    headings[heading] -= 1
                    continue
                if unkeyed_rows[unkeyed_row]:
                    unkeyed_rows[unkeyed_row] -= 1
                    continue
                if cells["task"] in unkeyed_names:
                    message = self.env._("%s has no key in Odoo, so a file cannot change it.", cells["task"])
                    self.errors.append((number, message))
                    continue
            self.rows.append((number, cells))
            if len(self.rows) > IMPORT_MAX_TASKS:
                message = self.env._("The file has more than %s tasks. Split it into smaller files.", IMPORT_MAX_TASKS)
                raise ImportFileError(message)
        self._check_merged_cells(content, workbook[name], columns, header_row)

    def _iter_rows(self, sheet):
        # the size a file states of itself can be wrong, and would cut its rows
        sheet.reset_dimensions()
        for number, values in enumerate(sheet.iter_rows(values_only=True, max_col=IMPORT_MAX_COLUMNS), start=1):
            if number > IMPORT_MAX_ROWS:
                message = self.env._(
                    "The file has more than %s rows. Delete the empty ones below the tasks.", IMPORT_MAX_ROWS
                )
                raise ImportFileError(message)
            yield values

    def _find_columns(self, rows):
        """({index: column key}, row number) of the header, by its titles in the user's language or in
        English."""
        keys_by_title = {}
        for gantt_excel in (self.gantt_excel.with_context(lang="en_US"), self.gantt_excel):
            # the chart's own title of the column, which the export gives its unit
            keys_by_title[gantt_excel.env._("Estimate").lower()] = "planned_hours"
            keys_by_title.update({title.lower(): key for key, title in gantt_excel._column_titles().items()})
        for number, values in rows:
            columns = {}
            unknown_titles = {}
            for index, value in enumerate(values):
                title = value.strip() if isinstance(value, str) else ""
                key = keys_by_title.get(title.lower())
                if key and key not in columns.values():
                    columns[index] = key
                elif title:
                    unknown_titles[index] = title
            if {"key", "task"} <= set(columns.values()):
                self.ignored_titles = [title for index, title in unknown_titles.items() if index < max(columns)]
                return columns, number
            if number >= IMPORT_MAX_HEADER_ROW:
                break
        raise ImportFileError(
            self.env._("The file has no header row with the columns Key and Task. Start from the template.")
        )

    def _read_source(self, workbook, columns):
        """Read the hidden sheet. Return the rows an import skips, counted by their cells: groups and stage
        history, tasks without a key; and the names of the latter."""
        headings, unkeyed_rows, unkeyed_names = Counter(), Counter(), set()
        if not self.is_exported:
            return headings, unkeyed_rows, unkeyed_names
        rows = self._iter_rows(workbook[self.source_sheet])
        header = next(rows, ())
        for values in rows:
            cells = {key: str(value or "") for key, value in zip(header, values) if key}
            if cells.get("kind") not in TASK_ROW_KINDS:
                headings[self._get_mark(cells, columns, HEADING_COLUMN_KEYS)] += 1
            elif cells.get("key"):
                self.source[cells["key"]] = cells
                self.source_counts[cells["key"]] += 1
            else:
                unkeyed_rows[self._get_mark(cells, columns, IMPORT_COLUMN_KEYS)] += 1
                unkeyed_names.add(cells.get("task"))
        return headings, unkeyed_rows, unkeyed_names

    def _get_mark(self, cells, columns, column_keys):
        """The cells of column_keys, of the columns the file still has."""
        present_keys = set(columns.values())
        return tuple(cells.get(key) or "" for key in column_keys if key in present_keys)

    def _cell_text(self, key, values, index, epoch):
        value = values[index] if index < len(values) else None
        if key in DAY_COLUMN_KEYS and isinstance(value, (int, float)) and not isinstance(value, bool):
            # a day in a cell that lost its date format
            try:
                value = from_excel(value, epoch)
            except (OverflowError, ValueError):
                return str(value)
            value = value if isinstance(value, date) else None
        return self.gantt_excel._cell_text(key, value)

    def _check_formulas(self, number, columns, values, formula_values):
        """A formula its program saved without a result reads as an empty cell, which clears a field."""
        for index, key in columns.items():
            formula = formula_values[index] if index < len(formula_values) else None
            value = values[index] if index < len(values) else None
            if value is None and formula is not None and str(formula).startswith("="):
                message = self.env._(
                    "%s: the formula has no saved result. Open the file in Excel, save it and choose it again.",
                    self.gantt_excel._column_titles()[key],
                )
                self.errors.append((number, message))
                return False
        return True

    def _check_merged_cells(self, content, sheet, columns, header_row):
        """Only the first of merged cells has a value: the others would clear a field."""
        read_indexes = [index for index, key in columns.items() if key in ("key", *IMPORT_COLUMN_KEYS)]
        with ZipFile(io.BytesIO(content)) as archive:
            merged_ranges = MERGED_CELLS.findall(archive.read(sheet._worksheet_path.lstrip("/")))
        for merged_range in merged_ranges:
            first_column, first_row, last_column, last_row = range_boundaries(merged_range.decode())
            if first_row > header_row and any(first_column <= index + 1 <= last_column for index in read_indexes):
                message = self.env._(
                    "Cells %s are merged. Unmerge them and fill in each one.",
                    "%s%s:%s%s"
                    % (get_column_letter(first_column), first_row, get_column_letter(last_column), last_row),
                )
                self.errors.append((first_row, message))
