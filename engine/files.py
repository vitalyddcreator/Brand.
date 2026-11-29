"""Bounded, text-only extraction. Office macros, remote URLs and external links are never invoked."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader

MAX_FILE = 8 * 1024 * 1024
MAX_TEXT = 15000


def read_document(name, data):
    if len(data) > MAX_FILE:
        raise ValueError("Файл больше 8 МБ.")
    ext = Path(name).suffix.lower()
    buf = BytesIO(data)
    if ext in {".xlsx", ".docx", ".pptx"}:
        with ZipFile(buf) as z:
            members = z.infolist()
            if len(members) > 3000 or sum(m.file_size for m in members) > 48 * 1024 * 1024:
                raise ValueError("Документ слишком большой после распаковки.")
        buf.seek(0)
    if ext in {".txt", ".md", ".csv"}:
        text = data.decode("utf-8-sig")
    elif ext == ".pdf":
        pages = PdfReader(buf).pages
        if len(pages) > 60:
            raise ValueError("Для пилота выберите до 60 страниц.")
        text = "\n".join("Стр. %d: %s" % (i+1,p.extract_text() or "") for i,p in enumerate(pages))
        if not any(c.isalpha() for c in text.replace("Стр.", "")):
            raise ValueError("В PDF нет извлекаемого текста. Пришлите текст или документ с текстовым слоем.")
    elif ext == ".docx":
        doc = Document(buf)
        text = "\n".join([p.text for p in doc.paragraphs] +
                         [" | ".join(c.text for c in row.cells) for t in doc.tables for row in t.rows])
    elif ext == ".pptx":
        pres = Presentation(buf)
        parts = []
        for i,s in enumerate(pres.slides,1):
            for sh in s.shapes:
                if sh.has_text_frame:
                    parts.append(f"{i}: {sh.text}")
                elif sh.has_table:
                    parts += [" | ".join(c.text for c in row.cells) for row in sh.table.rows]
        text = "\n".join(parts)
    elif ext == ".xlsx":
        wb = load_workbook(buf, data_only=True, read_only=True)
        try:
            lines = []
            for sheet in wb.worksheets:
                if (sheet.max_row or 0) > 500 or (sheet.max_column or 0) > 50:
                    raise ValueError("Для пилота пришлите таблицу до 500 строк и 50 столбцов.")
                lines.append(sheet.title)
                for row in sheet.iter_rows(values_only=True):
                    if any(v is not None for v in row):
                        lines.append(" | ".join("" if v is None else str(v) for v in row))
            text = "\n".join(lines)
        finally:
            wb.close()
    else:
        raise ValueError("Поддерживаются TXT, MD, CSV, PDF, DOCX, PPTX и XLSX.")
    if not text.strip() or len(text) > MAX_TEXT:
        raise ValueError("Нужен непустой фрагмент до 15 000 знаков. Выберите нужные страницы или строки.")
    return text.strip()
