import re
from typing import List
from sqlmodel import Session, select

from models import KnowledgeItem, KnowledgeLink

WIKILINK_RE = re.compile(r"\[\[([^\[\]]+)\]\]")


def extract_wikilinks(content: str) -> List[str]:
    """
    Extrai titulos unicos referenciados como [[Titulo]] ou [[Titulo|Alias]].
    Ignora ancora de secao (#secao) ao resolver o titulo alvo.
    """
    if not content:
        return []
    targets: List[str] = []
    seen = set()
    for match in WIKILINK_RE.finditer(content):
        raw = match.group(1).strip()
        if not raw:
            continue
        target = raw.split("|", 1)[0].split("#", 1)[0].strip()
        key = target.lower()
        if target and key not in seen:
            seen.add(key)
            targets.append(target)
    return targets


def sync_wikilinks(session: Session, item: KnowledgeItem) -> int:
    """
    Sincroniza links automaticos (link_type='wikilink') originados de [[...]] no content do item.
    Links manuais (reference, related, child, parent) nao sao alterados.
    Retorna a quantidade de wikilinks ativos vinculados.
    """
    titles = extract_wikilinks(item.content or "")

    # Mapear todos os itens existentes por titulo (lowercase)
    all_items = session.exec(select(KnowledgeItem)).all()
    title_map = {other.title.strip().lower(): other for other in all_items if other.id != item.id}

    desired_target_ids = set()
    for t in titles:
        target = title_map.get(t.lower())
        if target:
            desired_target_ids.add(target.id)

    # Buscar wikilinks de saida atuais deste item
    existing_wikilinks = session.exec(
        select(KnowledgeLink).where(
            KnowledgeLink.from_id == item.id,
            KnowledgeLink.link_type == "wikilink",
        )
    ).all()

    existing_target_ids = set()
    for link in existing_wikilinks:
        if link.to_id not in desired_target_ids:
            session.delete(link)
        else:
            existing_target_ids.add(link.to_id)

    for target_id in desired_target_ids - existing_target_ids:
        session.add(
            KnowledgeLink(
                from_id=item.id,
                to_id=target_id,
                link_type="wikilink",
            )
        )

    session.commit()
    return len(desired_target_ids)
