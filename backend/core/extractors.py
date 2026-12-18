from typing import List, Optional, Tuple


def extract_document_pages(filepath: str, extension: str) -> List[Tuple[Optional[int], str]]:
    """
    Extrai texto de arquivos suportados preservando o numero da pagina/aba quando disponivel.
    Retorna lista de tuplas (page_number | None, text).
    """
    ext = extension.lower()

    if ext == ".pdf":
        try:
            from PyPDF2 import PdfReader

            reader = PdfReader(filepath)
            pages: List[Tuple[Optional[int], str]] = []
            for idx, page in enumerate(reader.pages, start=1):
                page_text = (page.extract_text() or "").strip()
                if page_text:
                    pages.append((idx, page_text))
            return pages if pages else [(1, "(PDF sem texto extraível)")]
        except Exception as e:
            return [(None, f"(Erro ao extrair PDF: {str(e)})")]

    if ext == ".docx":
        try:
            from docx import Document as DocxDocument

            doc = DocxDocument(filepath)
            blocks: List[str] = []
            for p in doc.paragraphs:
                if p.text.strip():
                    blocks.append(p.text.strip())
            for table in doc.tables:
                for row in table.rows:
                    cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if cells:
                        blocks.append(" | ".join(cells))
            full_text = "\n\n".join(blocks).strip()
            return [(1, full_text or "(DOCX vazio)")]
        except Exception as e:
            return [(None, f"(Erro ao extrair DOCX: {str(e)})")]

    if ext == ".xlsx":
        try:
            from openpyxl import load_workbook

            wb = load_workbook(filepath, data_only=True, read_only=True)
            sheets: List[Tuple[Optional[int], str]] = []
            for idx, sheet_name in enumerate(wb.sheetnames, start=1):
                ws = wb[sheet_name]
                rows_text: List[str] = [f"## Planilha: {sheet_name}"]
                for row in ws.iter_rows(values_only=True):
                    vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                    if vals:
                        rows_text.append(" | ".join(vals))
                if len(rows_text) > 1:
                    sheets.append((idx, "\n".join(rows_text)))
            wb.close()
            return sheets if sheets else [(1, "(XLSX vazio)")]
        except Exception as e:
            return [(None, f"(Erro ao extrair XLSX: {str(e)})")]

    # TXT, MD, CSV, JSON, codigo-fonte
    try:
        with open(filepath, "r", encoding="utf-8") as f:
            return [(1, f.read())]
    except UnicodeDecodeError:
        with open(filepath, "r", encoding="latin-1") as f:
            return [(1, f.read())]


def pages_to_full_text(pages: List[Tuple[Optional[int], str]]) -> str:
    """Combina as paginas extraidas em um texto completo legivel."""
    if len(pages) == 1:
        return pages[0][1]
    parts = []
    for page_num, text in pages:
        prefix = f"--- Página {page_num} ---\n" if page_num is not None else ""
        parts.append(f"{prefix}{text}")
    return "\n\n".join(parts)


def chunk_pages(
    pages: List[Tuple[Optional[int], str]],
    chunk_size: int = 900,
    overlap: int = 150,
) -> List[dict]:
    """
    Divide o texto extraido em chunks sobrepostos preservando page_number e chunk_index.
    """
    chunks: List[dict] = []
    chunk_index = 0
    step = max(chunk_size - overlap, 100)

    for page_num, raw_text in pages:
        cleaned = raw_text.strip()
        if not cleaned:
            continue
        if len(cleaned) <= chunk_size:
            chunks.append({
                "chunk_index": chunk_index,
                "page_number": page_num,
                "content": cleaned,
                "char_count": len(cleaned),
            })
            chunk_index += 1
            continue

        start = 0
        while start < len(cleaned):
            end = min(start + chunk_size, len(cleaned))
            slice_text = cleaned[start:end].strip()
            if slice_text:
                chunks.append({
                    "chunk_index": chunk_index,
                    "page_number": page_num,
                    "content": slice_text,
                    "char_count": len(slice_text),
                })
                chunk_index += 1
            if end >= len(cleaned):
                break
            start += step

    return chunks
