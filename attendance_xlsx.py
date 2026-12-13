"""Build the synthetic attendance workbook with Python's standard library only."""
from datetime import date, time
from io import BytesIO
from xml.etree.ElementTree import Element, SubElement, tostring
from zipfile import ZIP_DEFLATED, ZipFile

MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
HEADERS = ("레슨일", "시작 시간", "코트", "코치", "회원", "출결", "차감 횟수")
STATUSES = dict(pending="미기록", present="출석", absent="결석", member_cancel="회원 취소",
                coach_cancel="코치 취소", makeup="보강")
COACHES = {"coach-a": "코치 A", "coach-b": "코치 B"}
NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "http://schemas.openxmlformats.org/package/2006"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"


def append_row(sheet_data, row_number, values):
    row = SubElement(sheet_data, "row", r=str(row_number))
    for index, (value, style) in enumerate(values):
        attrs = {"r": f"{chr(65 + index)}{row_number}"}
        if style:
            attrs["s"] = str(style)
        if type(value) in (int, float):
            SubElement(SubElement(row, "c", attrs), "v").text = str(value)
        else:
            cell = SubElement(row, "c", {**attrs, "t": "inlineStr"})
            # Text is always a literal cell, never a formula.
            SubElement(SubElement(cell, "is"), "t", {XML_SPACE: "preserve"}).text = value


def date_cell(value):
    day = date.fromisoformat(value)
    if day < date(1900, 1, 1):
        return value, 0
    epoch = date(1899, 12, 31) if day < date(1900, 3, 1) else date(1899, 12, 30)
    return (day - epoch).days, 1


def time_cell(value):
    start = time.fromisoformat(value)
    return (3600 * start.hour + 60 * start.minute + start.second) / 86400, 2


def make_attendance_workbook(rows):
    sheet = Element("worksheet", xmlns=NS)
    views = SubElement(sheet, "sheetViews")
    view = SubElement(views, "sheetView", workbookViewId="0")
    SubElement(view, "pane", ySplit="1", topLeftCell="A2", activePane="bottomLeft", state="frozen")
    SubElement(view, "selection", pane="bottomLeft", activeCell="A2", sqref="A2")
    columns = SubElement(sheet, "cols")
    for i, width in enumerate([15, 14, 12, 13, 23, 16, 13], 1):
        SubElement(columns, "col", min=str(i), max=str(i), width=str(width), customWidth="1")
    data = SubElement(sheet, "sheetData")
    append_row(data, 1, [(column, 3) for column in HEADERS])
    for i, row in enumerate(rows, 2):
        append_row(data, i, [
            date_cell(row["date"]), time_cell(row["time"]),
            (row["court"], 0), (COACHES.get(row["coach"], row["coach"]), 0),
            (row["memberName"], 0), (STATUSES[row["status"]], 0), (int(row["deducted"]), 0),
        ])
    SubElement(sheet, "autoFilter", ref=f"A1:G{len(rows) + 1}")
    files = {
        "[Content_Types].xml": f'''<Types xmlns="{PKG}/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Default Extension="xml" ContentType="application/xml"/>
          <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
          <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
          <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
        </Types>''',
        "_rels/.rels": f'''<Relationships xmlns="{PKG}/relationships">
          <Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/>
        </Relationships>''',
        "xl/workbook.xml": f'''<workbook xmlns="{NS}" xmlns:r="{REL}">
          <bookViews><workbookView/></bookViews>
          <sheets><sheet name="출결·차감" sheetId="1" r:id="rId1"/></sheets>
        </workbook>''',
        "xl/_rels/workbook.xml.rels": f'''<Relationships xmlns="{PKG}/relationships">
          <Relationship Id="rId1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/>
          <Relationship Id="rId2" Type="{REL}/styles" Target="styles.xml"/>
        </Relationships>''',
        "xl/styles.xml": f'''<styleSheet xmlns="{NS}">
          <numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>
          <numFmt numFmtId="165" formatCode="hh:mm"/></numFmts>
          <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>
          <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
          <fills count="3"><fill><patternFill patternType="none"/></fill>
          <fill><patternFill patternType="gray125"/></fill>
          <fill><patternFill patternType="solid"><fgColor rgb="FF2538A7"/><bgColor indexed="64"/></patternFill></fill></fills>
          <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
          <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
          <cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
          <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
          <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
          <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
          <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
        </styleSheet>''',
        "xl/worksheets/sheet1.xml": tostring(sheet, encoding="utf-8", xml_declaration=True),
    }
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        for name, contents in files.items():
            archive.writestr(name, contents)
    return stream.getvalue()
