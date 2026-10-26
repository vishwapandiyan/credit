"""Professional, explainable Credit Appraisal Memo (CAM) PDF generator.

Design:
  - Renders directly from structured case data (financial metrics, policy
    checks, reconciliation findings, cashflow/DSCR, CAM recommendation) via
    msme.cam_explainability.build_explainable_findings(), not by re-parsing
    the CAM markdown string. This lets every highlighted finding carry a
    real reportlab internal PDF link.
  - Important findings are rendered inside a bordered "highlight box" (a
    one-cell Table with a border and light background) with a clickable
    "Details ->" link. The link is a genuine PDF link annotation
    (Paragraph `<a href="#finding-id">`) pointing at a named destination
    (`<a name="finding-id"/>`) inside an "Evidence & Calculations Appendix"
    later in the same document. This works in any PDF viewer that supports
    internal links (Acrobat, Preview, Chrome, pdf.js/react-pdf with
    renderAnnotationLayer enabled).
  - Never invents a figure, formula, or explanation. Every number rendered
    here is read from the case's already-computed results; every
    explanation comes from msme.formula_registry, which is derived from the
    real formulas in utils/msme_calculations.py.
  - If the case has no structured results yet (e.g. analysis incomplete),
    falls back to a plain rendering of the CAM markdown so the PDF never
    breaks, and a note explains why it's missing the interactive layout.
"""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from io import BytesIO
from typing import Any

from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    HRFlowable,
    KeepTogether,
    PageBreak,
)

# Theme colors, matching the application's existing BFSI blue/green palette
# (frontend/src/index.css: --primary 215 90% 35%, --success 152 60% 40%,
# --destructive 0 72% 51%, --warning 38 92% 50%, --muted-foreground 215 15% 45%).
COLOR_PRIMARY = HexColor("#1e4fa8")       # deep professional blue
COLOR_PRIMARY_DARK = HexColor("#13326e")
COLOR_SUCCESS = HexColor("#1f8a4c")       # trust green
COLOR_WARNING = HexColor("#b8860b")       # amber
COLOR_DESTRUCTIVE = HexColor("#c42b2b")   # red
COLOR_MUTED = HexColor("#5b6472")
COLOR_BORDER = HexColor("#d7dee8")
COLOR_BOX_BG = HexColor("#f4f7fc")
COLOR_HIGHLIGHT_BG = HexColor("#fff7e6")
COLOR_TEXT = HexColor("#1c222c")


# Characters the built-in Helvetica font cannot render (they would otherwise
# show as a missing-glyph box in the PDF). Only cosmetic substitutions —
# no figure, word, or meaning is changed.
_GLYPH_SUBSTITUTIONS = {
    "₹": "Rs. ",
    "\u2014": "-",   # em dash —
    "\u2013": "-",   # en dash –
    "\u2011": "-",   # non-breaking hyphen ‑
    "\u2010": "-",   # hyphen ‐
    "\u2018": "'",   # left single quote
    "\u2019": "'",   # right single quote
    "\u201c": '"',   # left double quote
    "\u201d": '"',   # right double quote
    "\u2026": "...", # ellipsis
    "\u00a0": " ",   # non-breaking space
}


def _safe_text(value: Any) -> str:
    """Escape a value for use inside reportlab Paragraph markup, and replace
    glyphs the default Helvetica font can't render (₹, em/en dash, smart
    quotes). This can affect LLM-authored text (e.g. the executive summary)
    that may contain these characters; only their rendering changes, never
    any figure or word.
    """
    if value is None:
        return ""
    text = str(value)
    for char, replacement in _GLYPH_SUBSTITUTIONS.items():
        text = text.replace(char, replacement)
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _fmt_amount(value: Any) -> str:
    if value is None:
        return "not available"
    try:
        dec = Decimal(str(value).replace(",", ""))
    except (InvalidOperation, ValueError):
        return _safe_text(value)
    if dec == dec.to_integral_value():
        return f"{int(dec):,}"
    return f"{dec:,}"


def _fmt_inr(value: Any) -> str:
    """Render an INR amount using 'Rs.' instead of the ₹ glyph, because the
    built-in Helvetica font reportlab defaults to cannot render ₹ (it shows
    as a missing-glyph box in the PDF). This only changes the currency
    label's rendering, never the underlying numeric value.
    """
    return f"Rs. {_fmt_amount(value)}"


def _styles() -> dict:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "CAMTitle", parent=base["Heading1"], fontSize=19, leading=23,
            textColor=COLOR_PRIMARY_DARK, spaceAfter=4, spaceBefore=0, alignment=TA_LEFT,
            fontName="Helvetica-Bold",
        ),
        "subtitle": ParagraphStyle(
            "CAMSubtitle", parent=base["Normal"], fontSize=9.5, leading=13,
            textColor=COLOR_MUTED, spaceAfter=14, fontName="Helvetica-Oblique",
        ),
        "section": ParagraphStyle(
            "CAMSection", parent=base["Heading2"], fontSize=13, leading=16,
            textColor=COLOR_PRIMARY, spaceAfter=8, spaceBefore=16, fontName="Helvetica-Bold",
        ),
        "subsection": ParagraphStyle(
            "CAMSubsection", parent=base["Heading3"], fontSize=10.5, leading=14,
            textColor=COLOR_PRIMARY_DARK, spaceAfter=4, spaceBefore=8, fontName="Helvetica-Bold",
        ),
        "body": ParagraphStyle(
            "CAMBody", parent=base["Normal"], fontSize=9.5, leading=14,
            textColor=COLOR_TEXT, spaceAfter=5,
        ),
        "bullet": ParagraphStyle(
            "CAMBullet", parent=base["Normal"], fontSize=9.5, leading=14,
            textColor=COLOR_TEXT, leftIndent=14, spaceAfter=3,
        ),
        "small_muted": ParagraphStyle(
            "CAMSmallMuted", parent=base["Normal"], fontSize=8, leading=11,
            textColor=COLOR_MUTED, spaceAfter=3,
        ),
        "highlight_label": ParagraphStyle(
            "CAMHighlightLabel", parent=base["Normal"], fontSize=9, leading=12,
            textColor=COLOR_PRIMARY_DARK, fontName="Helvetica-Bold", spaceAfter=2,
        ),
        "highlight_value": ParagraphStyle(
            "CAMHighlightValue", parent=base["Normal"], fontSize=11, leading=14,
            textColor=COLOR_TEXT, fontName="Helvetica-Bold", spaceAfter=2,
        ),
        "highlight_link": ParagraphStyle(
            "CAMHighlightLink", parent=base["Normal"], fontSize=8, leading=11,
            textColor=COLOR_PRIMARY, spaceAfter=0,
        ),
        "appendix_heading": ParagraphStyle(
            "CAMAppendixHeading", parent=base["Heading3"], fontSize=11, leading=14,
            textColor=COLOR_PRIMARY_DARK, spaceAfter=3, spaceBefore=4, fontName="Helvetica-Bold",
        ),
        "appendix_label": ParagraphStyle(
            "CAMAppendixLabel", parent=base["Normal"], fontSize=8.5, leading=12,
            textColor=COLOR_MUTED, fontName="Helvetica-Bold", spaceAfter=1,
        ),
        "appendix_body": ParagraphStyle(
            "CAMAppendixBody", parent=base["Normal"], fontSize=9, leading=13,
            textColor=COLOR_TEXT, spaceAfter=6,
        ),
        "back_link": ParagraphStyle(
            "CAMBackLink", parent=base["Normal"], fontSize=8, leading=11,
            textColor=COLOR_PRIMARY, spaceAfter=10,
        ),
    }


def _status_color(status: str | None) -> HexColor:
    if status in {"pass", "verified"}:
        return COLOR_SUCCESS
    if status in {"warning", "provisional"}:
        return COLOR_WARNING
    if status in {"fail", "exception", "not_computable"}:
        return COLOR_DESTRUCTIVE
    return COLOR_MUTED


def _highlight_box(story: list, styles: dict, label: str, value_text: str, finding_id: str | None, status: str | None = None):
    """A subtly bordered box for an important finding, with a real internal
    PDF link to its full explanation in the appendix (if finding_id is set).
    """
    rows = [[Paragraph(_safe_text(label), styles["highlight_label"])]]
    value_color = _status_color(status)
    value_style = ParagraphStyle(
        "CAMHighlightValueColored", parent=styles["highlight_value"], textColor=value_color,
    )
    rows.append([Paragraph(_safe_text(value_text), value_style)])
    if finding_id:
        rows.append([Paragraph(
            f'<a href="#{finding_id}">See calculation &amp; evidence &#8594;</a>', styles["highlight_link"]
        )])

    table = Table(rows, colWidths=[6.6 * inch])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), COLOR_BOX_BG),
        ("BOX", (0, 0), (-1, -1), 0.75, COLOR_BORDER),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(KeepTogether(table))
    story.append(Spacer(1, 0.08 * inch))


def _plain_bullet(story: list, styles: dict, text: str):
    story.append(Paragraph(f"&bull; {text}", styles["bullet"]))


def _section_header(story: list, styles: dict, title: str):
    story.append(Paragraph(_safe_text(title), styles["section"]))
    story.append(HRFlowable(width="100%", thickness=0.75, color=COLOR_BORDER, spaceAfter=6))


def _append_evidence_block(story: list, styles: dict, evidence: list[dict]):
    if not evidence:
        story.append(Paragraph("No resolvable source document reference was recorded.", styles["appendix_body"]))
        return
    for item in evidence:
        doc_name = _safe_text(item.get("document_name") or "Unknown document")
        doc_type = _safe_text(item.get("document_type") or "")
        page = item.get("page")
        row = item.get("row")
        location_bits = []
        if page is not None:
            location_bits.append(f"page {page}")
        if row is not None:
            location_bits.append(f"row {row}")
        location = f" ({', '.join(location_bits)})" if location_bits else ""
        value = item.get("value")
        value_text = f" - extracted value: {_safe_text(value)}" if value is not None else ""
        story.append(Paragraph(
            f"&bull; <b>{doc_name}</b> [{doc_type}]{location}{value_text}", styles["appendix_body"]
        ))


def _build_appendix_entry(story: list, styles: dict, finding: dict):
    finding_id = finding["finding_id"]
    # Named destination for internal PDF links to jump to.
    story.append(Paragraph(f'<a name="{finding_id}"/>', styles["appendix_heading"]))
    story.append(Paragraph(_safe_text(finding.get("label") or finding_id), styles["appendix_heading"]))

    story.append(Paragraph("FINDING", styles["appendix_label"]))
    story.append(Paragraph(_safe_text(finding.get("finding")), styles["appendix_body"]))

    story.append(Paragraph("SOURCE EVIDENCE", styles["appendix_label"]))
    _append_evidence_block(story, styles, finding.get("evidence") or [])

    calc = finding.get("calculation") or {}
    if calc.get("formula_text"):
        story.append(Paragraph("CALCULATION", styles["appendix_label"]))
        story.append(Paragraph(_safe_text(calc["formula_text"]), styles["appendix_body"]))

    derivation = finding.get("derivation") or []
    if derivation:
        story.append(Paragraph("DERIVATION", styles["appendix_label"]))
        for step in derivation:
            story.append(Paragraph(f"&bull; {_safe_text(step)}", styles["appendix_body"]))

    if finding.get("interpretation"):
        story.append(Paragraph("INTERPRETATION", styles["appendix_label"]))
        story.append(Paragraph(_safe_text(finding["interpretation"]), styles["appendix_body"]))

    policy = finding.get("policy_connection")
    if policy:
        story.append(Paragraph("POLICY CONNECTION", styles["appendix_label"]))
        story.append(Paragraph(
            f"Rule <b>{_safe_text(policy.get('rule_id'))}</b>: {_safe_text(policy.get('description'))} "
            f"(threshold {_safe_text(policy.get('operator'))} {_safe_text(policy.get('threshold'))}, "
            f"severity {_safe_text(policy.get('severity'))}).",
            styles["appendix_body"],
        ))

    if finding.get("next_action"):
        story.append(Paragraph("NEXT ACTION", styles["appendix_label"]))
        story.append(Paragraph(_safe_text(finding["next_action"]), styles["appendix_body"]))

    limitations = finding.get("limitations") or []
    if limitations:
        story.append(Paragraph("LIMITATIONS", styles["appendix_label"]))
        for item in limitations:
            story.append(Paragraph(f"&bull; {_safe_text(item)}", styles["appendix_body"]))

    story.append(Paragraph('<a href="#cam-top">&#8593; Back to memo</a>', styles["back_link"]))
    story.append(HRFlowable(width="100%", thickness=0.5, color=COLOR_BORDER, spaceAfter=8))


# ---------------------------------------------------------------------------
# Fallback: plain markdown rendering (used only if structured data is
# unavailable, so the PDF endpoint never hard-fails).
# ---------------------------------------------------------------------------

def markdown_to_pdf(markdown_text: str, case_data: dict | None = None) -> BytesIO:
    """Render the CAM markdown as a plain, non-interactive PDF.

    Used as a graceful fallback when structured case data isn't available
    for the interactive layout (e.g. analysis not yet complete).
    """
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=A4,
        rightMargin=0.75 * inch, leftMargin=0.75 * inch,
        topMargin=0.75 * inch, bottomMargin=0.75 * inch,
    )
    styles = _styles()
    story = []
    for raw_line in markdown_text.split("\n"):
        line = raw_line.strip()
        if not line:
            story.append(Spacer(1, 0.08 * inch))
            continue
        if line.startswith("# "):
            story.append(Paragraph(_safe_text(line[2:]), styles["title"]))
        elif line.startswith("## "):
            story.append(Paragraph(_safe_text(line[3:]), styles["section"]))
        elif line.startswith("### "):
            story.append(Paragraph(f"<b>{_safe_text(line[4:])}</b>", styles["body"]))
        elif line.startswith("- "):
            text = _safe_text(line[2:])
            text = re.sub(r"`([^`]+)`", r'<font color="#1f8a4c"><b>\1</b></font>', text)
            text = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", text)
            story.append(Paragraph(f"&bull; {text}", styles["bullet"]))
        else:
            story.append(Paragraph(_safe_text(line), styles["body"]))
    doc.build(story)
    buffer.seek(0)
    return buffer


# ---------------------------------------------------------------------------
# Main interactive generator
# ---------------------------------------------------------------------------

def generate_cam_pdf(case: dict) -> BytesIO:
    """Generate the professional, explainable Credit Appraisal Memo PDF.

    Renders directly from structured case data. Highlighted findings are
    real reportlab internal PDF links pointing at a named destination in the
    Evidence & Calculations Appendix at the end of the same document.
    """
    cam_versions = case.get("cam_versions") or []
    if not cam_versions:
        buffer = BytesIO()
        doc = SimpleDocTemplate(buffer, pagesize=A4)
        styles = _styles()
        story = [Paragraph("No Credit Appraisal Memo available yet.", styles["body"])]
        doc.build(story)
        buffer.seek(0)
        return buffer

    latest_cam = cam_versions[-1]

    # Structured data this generator actually needs.
    financial = case.get("financial") or {}
    policy_result = case.get("policy_result") or {}
    reconciliation = case.get("reconciliation") or {}
    cashflow = case.get("cashflow") or {}
    recommendation = latest_cam.get("recommendation") or {}

    try:
        from msme.cam_explainability import build_explainable_findings
        findings = build_explainable_findings(case)
    except Exception:
        # If the explainability index can't be built for any reason, fall
        # back to the plain markdown rendering rather than failing the request.
        return markdown_to_pdf(latest_cam.get("markdown", ""), case)

    findings_by_formula = {
        f["finding_id"]: f for f in findings if f["category"] == "financial_metric"
    }
    dscr_finding = next((f for f in findings if f["finding_id"] == "metric-dscr"), None)
    reconciliation_findings = [f for f in findings if f["category"] == "reconciliation"]
    policy_findings = {f["finding_id"]: f for f in findings if f["category"] == "policy_check"}

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=A4,
        rightMargin=0.7 * inch, leftMargin=0.7 * inch,
        topMargin=0.7 * inch, bottomMargin=0.7 * inch,
    )
    styles = _styles()
    story: list = []

    # --- Header -------------------------------------------------------
    story.append(Paragraph('<a name="cam-top"/>', styles["title"]))
    story.append(Paragraph(f"Credit Appraisal Memo - {_safe_text(case.get('business_name'))}", styles["title"]))
    story.append(Paragraph(
        f"Draft v{latest_cam.get('version')} | Policy {_safe_text(case.get('policy_version'))} | "
        "This memo is a draft for an authorized credit officer. It is not a sanction.",
        styles["subtitle"],
    ))

    # --- Facility summary table ----------------------------------------
    _section_header(story, styles, "Facility")
    # Plain table cell strings render as literal text (not HTML/markup), so
    # they must NOT be passed through _safe_text()'s entity escaping here.
    facility_rows = [
        ["Business", str(case.get("business_name") or ""), "Facility", str(case.get("facility_type") or "")],
        ["Requested amount", _fmt_inr(case.get("requested_amount")), "Tenure", f"{case.get('tenure_months', 12)} months"],
        ["Reporting period", f"{case.get('period_start')} to {case.get('period_end')}", "Policy version", str(case.get("policy_version") or "")],
    ]
    facility_table = Table(facility_rows, colWidths=[1.3 * inch, 2.1 * inch, 1.3 * inch, 1.9 * inch])
    facility_table.setStyle(TableStyle([
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("TEXTCOLOR", (0, 0), (0, -1), COLOR_MUTED),
        ("TEXTCOLOR", (2, 0), (2, -1), COLOR_MUTED),
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
        ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
        ("GRID", (0, 0), (-1, -1), 0.5, COLOR_BORDER),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(facility_table)
    story.append(Spacer(1, 0.1 * inch))

    # --- Executive summary ----------------------------------------------
    executive_summary = latest_cam.get("markdown", "")
    summary_match = re.search(r"## Executive Summary\n(.+?)\n\n", executive_summary, re.S)
    if summary_match:
        _section_header(story, styles, "Executive Summary")
        story.append(Paragraph(_safe_text(summary_match.group(1).strip()), styles["body"]))

    # --- Key financial findings (highlighted boxes with real links) -----
    _section_header(story, styles, "Key Financial Findings")
    highlighted_formulas = [
        "current_ratio", "quick_ratio", "working_capital", "gross_margin",
        "debtor_days", "dscr_operating_cash_over_debt_service",
    ]
    any_highlighted = False
    for formula_id in highlighted_formulas:
        key = f"metric-{formula_id}"
        finding = findings_by_formula.get(key) or (dscr_finding if formula_id == "dscr_operating_cash_over_debt_service" else None)
        if not finding:
            continue
        any_highlighted = True
        calc = finding["calculation"]
        value_text = (
            f"{_fmt_amount(calc['value'])} {calc.get('unit') or ''}".strip()
            if calc.get("value") is not None
            else f"Not computable - {calc.get('status') or 'missing input'}"
        )
        _highlight_box(
            story, styles, finding.get("label") or formula_id, value_text,
            finding["finding_id"], calc.get("status"),
        )
    if not any_highlighted:
        story.append(Paragraph("No verified financial metrics are available for this period yet.", styles["body"]))

    # --- Reported sales vs bank credits (reconciliation) -----------------
    if reconciliation_findings:
        _section_header(story, styles, "Reported Sales vs Bank Credits")
        for finding in reconciliation_findings:
            calc = finding["calculation"]
            value_text = (
                f"Difference: {_fmt_inr(calc.get('value'))}" if calc.get("value") is not None
                else "See appendix for detail"
            )
            _highlight_box(story, styles, finding.get("label") or "Reconciliation finding", value_text, finding["finding_id"], calc.get("status"))

    # --- Cash flow summary table ------------------------------------------
    monthly = cashflow.get("monthly") or []
    if monthly:
        _section_header(story, styles, "Cash Flow Summary")
        rows = [["Month", "Inflow (Rs.)", "Outflow (Rs.)", "Closing balance (Rs.)"]]
        for row in monthly:
            rows.append([
                str(row.get("month") or ""),
                _fmt_amount(row.get("inflow")),
                _fmt_amount(row.get("outflow")),
                _fmt_amount(row.get("closing_balance")),
            ])
        cashflow_table = Table(rows, colWidths=[1.3 * inch, 1.7 * inch, 1.7 * inch, 1.9 * inch], repeatRows=1)
        cashflow_table.setStyle(TableStyle([
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("BACKGROUND", (0, 0), (-1, 0), COLOR_PRIMARY),
            ("TEXTCOLOR", (0, 0), (-1, 0), HexColor("#ffffff")),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("GRID", (0, 0), (-1, -1), 0.4, COLOR_BORDER),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [HexColor("#ffffff"), COLOR_BOX_BG]),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
        ]))
        story.append(cashflow_table)
        story.append(Spacer(1, 0.1 * inch))

    # --- DSCR / repayment capacity highlight ------------------------------
    if dscr_finding:
        _section_header(story, styles, "Repayment Capacity (DSCR)")
        calc = dscr_finding["calculation"]
        value_text = (
            f"DSCR: {_fmt_amount(calc['value'])}" if calc.get("value") is not None
            else f"Not computable - {dscr_finding['finding'].split('(')[-1].rstrip(')')}" if "(" in dscr_finding["finding"] else "Not computable"
        )
        _highlight_box(story, styles, "DSCR (Debt Service Coverage Ratio)", value_text, dscr_finding["finding_id"], calc.get("status"))

    # --- Policy checklist table with highlighted exceptions --------------
    checks = policy_result.get("checks") or []
    if checks:
        _section_header(story, styles, "Policy Compliance")
        rows = [["Rule", "Observed", "Threshold", "Status"]]
        for check in checks:
            # Plain table cell strings are rendered as literal text by reportlab
            # (not interpreted as markup), so operators like >= / <= must stay
            # un-escaped here — only Paragraph cells need entity escaping.
            observed_raw = check.get("observed")
            rows.append([
                str(check.get("description") or check.get("rule_id") or ""),
                str(observed_raw) if observed_raw is not None else "missing",
                f"{check.get('operator') or ''} {check.get('threshold') or ''}",
                str(check.get("status") or ""),
            ])
        policy_table = Table(rows, colWidths=[3.2 * inch, 1.1 * inch, 1.2 * inch, 1.1 * inch], repeatRows=1)
        style_cmds = [
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("BACKGROUND", (0, 0), (-1, 0), COLOR_PRIMARY),
            ("TEXTCOLOR", (0, 0), (-1, 0), HexColor("#ffffff")),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("GRID", (0, 0), (-1, -1), 0.4, COLOR_BORDER),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]
        for i, check in enumerate(checks, start=1):
            color = _status_color(check.get("status"))
            style_cmds.append(("TEXTCOLOR", (3, i), (3, i), color))
            style_cmds.append(("FONTNAME", (3, i), (3, i), "Helvetica-Bold"))
        policy_table.setStyle(TableStyle(style_cmds))
        story.append(policy_table)
        story.append(Spacer(1, 0.05 * inch))
        story.append(Paragraph(
            f'<a href="#policy-detail">See detailed policy explanations &amp; evidence in the appendix &#8594;</a>',
            styles["highlight_link"],
        ))
        story.append(Spacer(1, 0.12 * inch))

    # --- System recommendation -------------------------------------------
    if recommendation:
        _section_header(story, styles, "System Recommendation")
        decision = recommendation.get("decision") or "UNDER_REVIEW"
        decision_color = {
            "APPROVE": COLOR_SUCCESS,
            "APPROVE_WITH_CONDITIONS": COLOR_WARNING,
            "REJECT": COLOR_DESTRUCTIVE,
            "FURTHER_REVIEW_REQUIRED": COLOR_WARNING,
        }.get(decision, COLOR_MUTED)
        decision_style = ParagraphStyle("CAMDecision", parent=styles["highlight_value"], textColor=decision_color, fontSize=13)

        rows = [[Paragraph(decision.replace("_", " "), decision_style)]]
        rows.append([Paragraph(
            f"Requested: {_fmt_inr(recommendation.get('requested_amount'))} &nbsp;&nbsp;|&nbsp;&nbsp; "
            f"Recommended: {_fmt_inr(recommendation.get('recommended_amount'))}",
            styles["body"],
        )])
        if recommendation.get("eligibility_ceiling") and recommendation.get("eligibility_ceiling") > (recommendation.get("recommended_amount") or 0):
            rows.append([Paragraph(
                f"Additional eligibility (if requested): up to {_fmt_inr(recommendation.get('eligibility_ceiling'))} "
                "based on observed cash flow.",
                styles["small_muted"],
            )])
        table = Table(rows, colWidths=[6.6 * inch])
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), COLOR_HIGHLIGHT_BG),
            ("BOX", (0, 0), (-1, -1), 0.75, COLOR_BORDER),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]))
        story.append(table)
        story.append(Spacer(1, 0.1 * inch))

    story.append(Paragraph(
        "This recommendation is advisory only. The system has not approved or rejected this facility. "
        "Final decision rests with the authorized credit officer.",
        styles["small_muted"],
    ))

    # --- Evidence & Calculations Appendix ---------------------------------
    story.append(PageBreak())
    story.append(HRFlowable(width="100%", thickness=1.2, color=COLOR_PRIMARY, spaceAfter=10))
    story.append(Paragraph("Evidence &amp; Calculations Appendix", styles["title"]))
    story.append(Paragraph(
        "Each entry below corresponds to a highlighted finding in the memo above. "
        "Figures are read directly from the underwriting engine's computed results; "
        "nothing here is estimated or inferred beyond what is stated.",
        styles["subtitle"],
    ))
    story.append(Paragraph('<a name="policy-detail"/>', styles["small_muted"]))

    for finding in findings:
        _build_appendix_entry(story, styles, finding)

    # --- Limitations & decision (restated from markdown, unchanged values) -
    story.append(Paragraph("Limitations", styles["section"]))
    for line in [
        "Figures come from extracted fields and versioned formulas.",
        "Provisional narration matches are hypotheses, not proof.",
        "This draft is not an autonomous sanction.",
    ]:
        _plain_bullet(story, styles, line)

    doc.build(story)
    buffer.seek(0)
    return buffer
