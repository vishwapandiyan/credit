"""Deterministic normalization for extracted financial fields.

This module never calls an LLM and never guesses a canonical field_id by
"looks close enough" string similarity — only exact (after normalization)
alias matches against `msme.field_registry`. Everything here is pure,
testable, deterministic code, consistent with "use deterministic code for
calculations and validation; use AI for semantic interpretation only when
necessary."

Two independent normalization concerns are handled:
  1. VALUE normalization — Indian number formats (comma grouping, lakh/
     crore suffixes and words, parenthesized negatives, currency symbols,
     INR unit text) -> a plain decimal string utils/msme_calculations.py
     can parse directly (it already strips commas and treats the value as
     a Decimal; this module ensures lakhs/crores are expanded to full
     rupees and negatives use a leading '-', so a figure quoted as "₹12.5
     Lakh" or "(50,000)" means the same thing to the calculation layer as
     "1250000" or "-50000").
  2. LABEL normalization — mapping a raw extracted label (e.g. "Sundry
     Debtors", "Trade Receivables (₹ in Lakhs)") to a canonical field_id
     from the registry, using only the registry's deterministic alias
     table. No canonical field_id is ever produced here that isn't already
     in `msme.field_registry.REGISTRY_FIELD_IDS`.

Neither function fabricates a value or a mapping. If a label can't be
matched or a value can't be parsed, the caller gets an explicit `None` /
"ambiguous" result, never a zero or a guess.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field as dataclass_field
from datetime import date
from decimal import Decimal, InvalidOperation

from msme.field_registry import ALIASES_IMPLY_ALSO, REGISTRY_FIELD_IDS, _norm_alias, all_aliases

_ALIAS_INDEX = all_aliases()

_CURRENCY_SYMBOLS = ("₹", "rs.", "rs ", "inr", "Rs.", "INR")
_LAKH_PATTERN = re.compile(r"(?i)\blakh(s)?\b")
_CRORE_PATTERN = re.compile(r"(?i)\bcrore(s)?\b")
_THOUSAND_PATTERN = re.compile(r"(?i)\bthousand\b")


@dataclass(frozen=True)
class NormalizedAmount:
    """Result of normalizing a raw numeric value string.

    `value` is a plain decimal string (no commas, no unit words, no
    currency symbol) when parsing succeeded, else None. `detail` always
    describes exactly what transformation (if any) was applied, so the
    caller can store it as provenance rather than silently rewriting a
    number.
    """
    value: str | None
    scale_applied: str | None  # "lakh" | "crore" | "thousand" | None
    had_currency_symbol: bool
    was_negative_parens: bool
    detail: str


def normalize_amount(raw: str | int | float | Decimal | None, unit_hint: str | None = None) -> NormalizedAmount:
    """Parse an Indian-formatted financial figure into a plain decimal string.

    Handles, deterministically:
      - thousands separators: "15,00,000" or "1,500,000" -> "1500000"
      - currency symbols/prefixes: "₹12,500", "Rs. 12500", "INR 12500"
      - lakh/crore SUFFIX WORDS attached to the number itself:
        "12.5 Lakh", "2 Crore", "2.5 Cr" -> expanded to full rupees
      - a `unit_hint` (e.g. a column header or document-level note saying
        "figures in lakhs") applied when the number itself has no suffix
        word — this is the common real-world case where a whole statement
        is captioned "₹ in Lakhs" once rather than per cell.
      - parenthesized negatives: "(50,000)" -> "-50000" (standard
        accounting notation for a negative/deduction)
      - a trailing "Cr"/"Dr" bank-statement suffix is NOT treated as
        crore here — that is handled by the caller, since "Cr"/"Dr" in a
        bank context means credit/debit, not crore, and conflating them
        would silently 10-million-x a transaction amount. This function
        only expands "Cr"/"Crore" when the string is a bare amount with no
        bank-statement context (the caller decides which parser to use).
    Never invents a value: if the string has no parseable digits, `value`
    is None and `detail` explains why.
    """
    if raw is None:
        return NormalizedAmount(None, None, False, False, "no value provided")
    text = str(raw).strip()
    if text == "":
        return NormalizedAmount(None, None, False, False, "empty value")

    had_currency = any(marker.lower() in text.lower() for marker in _CURRENCY_SYMBOLS)
    for marker in _CURRENCY_SYMBOLS:
        text = re.sub(re.escape(marker), "", text, flags=re.IGNORECASE)
    text = text.strip()

    was_negative_parens = text.startswith("(") and text.endswith(")")
    if was_negative_parens:
        text = text[1:-1].strip()

    scale_applied = None
    if _CRORE_PATTERN.search(text):
        scale_applied = "crore"
        text = _CRORE_PATTERN.sub("", text).strip()
    elif re.fullmatch(r"-?\d+(\.\d+)?\s*(?i:cr\.?)", text.strip()):
        # A bare trailing "Cr"/"Cr." directly after a number, with nothing
        # else in the string (e.g. "2 Cr", "2.5Cr."), is unambiguous crore
        # shorthand. This deliberately does NOT fire on bank-statement
        # narration text (which always has other words/punctuation around
        # it), so a transaction description ending in "...Cr" is never
        # mistaken for a crore-scaled amount.
        scale_applied = "crore"
        text = re.sub(r"(?i)cr\.?\s*$", "", text).strip()
    elif _LAKH_PATTERN.search(text):
        scale_applied = "lakh"
        text = _LAKH_PATTERN.sub("", text).strip()
    elif _THOUSAND_PATTERN.search(text):
        scale_applied = "thousand"
        text = _THOUSAND_PATTERN.sub("", text).strip()

    text = text.replace(",", "").strip()
    if text.endswith("-"):
        # Some ledgers write a trailing minus: "50000-"
        text = "-" + text[:-1]

    if not re.fullmatch(r"-?\d+(\.\d+)?", text):
        return NormalizedAmount(
            None, scale_applied, had_currency, was_negative_parens,
            f"could not parse a number from {raw!r} after removing currency/scale markers",
        )

    try:
        value = Decimal(text)
    except InvalidOperation:
        return NormalizedAmount(None, scale_applied, had_currency, was_negative_parens, f"invalid decimal: {text!r}")

    if was_negative_parens:
        value = -abs(value)

    effective_scale = scale_applied
    if effective_scale is None and unit_hint:
        hinted = unit_hint.strip().lower()
        if "crore" in hinted or hinted in {"cr", "crores"}:
            effective_scale = "crore"
        elif "lakh" in hinted or hinted in {"lac", "lacs", "lakhs"}:
            effective_scale = "lakh"
        elif "thousand" in hinted or hinted in {"'000", "000s"}:
            effective_scale = "thousand"

    multiplier = {"crore": Decimal("10000000"), "lakh": Decimal("100000"), "thousand": Decimal("1000")}.get(effective_scale)
    if multiplier is not None:
        value = value * multiplier

    detail_bits = []
    if had_currency:
        detail_bits.append("stripped currency symbol/prefix")
    if was_negative_parens:
        detail_bits.append("parenthesized negative converted to signed value")
    if scale_applied:
        detail_bits.append(f"expanded {scale_applied} suffix in the value itself")
    elif unit_hint and multiplier is not None:
        detail_bits.append(f"applied document-level unit hint ({unit_hint!r})")
    detail = "; ".join(detail_bits) or "parsed as a plain number"

    if value == value.to_integral_value():
        formatted = format(int(value), "d")
    else:
        formatted = format(value.normalize(), "f")
    return NormalizedAmount(formatted, scale_applied or (effective_scale if unit_hint else None), had_currency, was_negative_parens, detail)


# --- Period / date normalization --------------------------------------------

_FY_PATTERN = re.compile(r"(?i)\bFY\s*[- ]?\s*(\d{2,4})\s*[-/]\s*(\d{2,4})\b")
_ISO_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}")


def indian_financial_year_to_period(text: str) -> tuple[str, str] | None:
    """Convert "FY 2024-25" / "FY2024-2025" style labels to an explicit
    (period_start, period_end) ISO date pair for the Indian financial year
    (April 1 to March 31). Returns None if the text doesn't match that
    shape — never guesses a calendar-year period from a vague label.
    """
    match = _FY_PATTERN.search(text or "")
    if not match:
        return None
    start_part, end_part = match.group(1), match.group(2)
    start_year = int(start_part) if len(start_part) == 4 else 2000 + int(start_part)
    if len(end_part) == 2:
        end_year = (start_year // 100) * 100 + int(end_part)
        if end_year < start_year:
            end_year += 100
    else:
        end_year = int(end_part)
    if end_year != start_year + 1:
        # "FY2024-25" is the normal one-year-span shape. Anything else
        # (a mislabeled range) is not silently coerced into one.
        return None
    period_start = date(start_year, 4, 1).isoformat()
    period_end = date(end_year, 3, 31).isoformat()
    return period_start, period_end


def normalize_period_label(raw_period: str | None, fallback_start: str, fallback_end: str) -> str:
    """Resolve a period label to the "{start}/{end}" shape `msme.fields`
    expects. If `raw_period` is already in that shape (or ISO-prefixed), it
    is used as-is. If it looks like an Indian financial year ("FY2024-25"),
    it is converted to explicit dates. Otherwise falls back to the case's
    own period_start/period_end, exactly as the pre-existing code already
    does for untagged fields.
    """
    if raw_period:
        text = raw_period.strip()
        if "/" in text and _ISO_DATE_PATTERN.match(text.split("/", 1)[0]):
            return text
        fy = indian_financial_year_to_period(text)
        if fy:
            return f"{fy[0]}/{fy[1]}"
    return f"{fallback_start}/{fallback_end}"


# --- Label -> canonical field_id mapping (deterministic only) ---------------

@dataclass(frozen=True)
class FieldMapping:
    field_id: str | None
    confidence: float
    method: str  # "deterministic_alias" | "ambiguous" | "unmapped"
    matched_alias: str | None
    also_write: tuple[str, ...] = ()


def map_label_to_field(raw_label: str) -> FieldMapping:
    """Deterministic-only label mapping: normalize the raw label the same
    way registry aliases are normalized, then look it up in the exact
    alias index. No fuzzy/similarity matching — a label either matches a
    real registry alias after normalization, or it doesn't. Ambiguous
    labels (no exact match) are returned as unmapped so the caller can
    decide whether to ask an LLM to PROPOSE a mapping (never to invent one
    outside the registry) — see msme/field_mapping_llm.py.
    """
    if not raw_label or not raw_label.strip():
        return FieldMapping(None, 0.0, "unmapped", None)
    normalized = _norm_alias(raw_label)
    field_id = _ALIAS_INDEX.get(normalized)
    if field_id is None:
        return FieldMapping(None, 0.0, "unmapped", None)
    also_write = ALIASES_IMPLY_ALSO.get(normalized, ())
    return FieldMapping(field_id, 1.0, "deterministic_alias", normalized, also_write)


def validate_field_id(field_id: str | None) -> bool:
    """True only if field_id is a real canonical id in the registry. Used
    to reject any LLM-proposed mapping that names a field the registry
    does not define — the registry is the only source of truth for what a
    canonical field_id can be.
    """
    return field_id in REGISTRY_FIELD_IDS
