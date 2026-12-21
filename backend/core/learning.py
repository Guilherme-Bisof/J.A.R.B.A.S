"""
Sprint 5 — Learning Engine & Knowledge Inbox.
Analisa conversas e padroes do Cofre para sugerir novos conhecimentos/atualizacoes
sem gravar automaticamente como verdade permanente (validacao explicita do usuario).
"""
import json
import re
import threading
from collections import Counter
from typing import Dict, List, Optional, Tuple
from sqlmodel import Session, select

import database
from config import OLLAMA_BASE_URL, OLLAMA_MODEL
from core.ai.provider import OllamaProvider
from core.embeddings import index_item_embeddings, semantic_search
from core.fts import STOPWORDS_PT_EN, search_fts, upsert_fts_item
from core.wikilinks import sync_wikilinks
from models import (
    Conversation,
    KnowledgeItem,
    KnowledgeTagLink,
    LearningSuggestion,
    Message,
    Tag,
    utc_now,
)
from routers.vault import _sync_category, _sync_tags


def _normalize_title(title: str) -> str:
    return re.sub(r"\s+", " ", (title or "").strip().lower())


def _token_set(text: str) -> set:
    return {
        t.lower()
        for t in re.findall(r"[\wÀ-ÿ]+", text or "", flags=re.UNICODE)
        if len(t) > 2 and t.lower() not in STOPWORDS_PT_EN
    }


def find_potential_duplicate(
    session: Session,
    title: str,
    content: str,
    project_id: Optional[str] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """
    Detecta possivel duplicidade no Cofre por:
    1. Titulo identico/normalizado
    2. Alta sobreposicao lexical (FTS5 + Jaccard >= 0.55)
    3. Similaridade semantica local >= 0.82
    """
    norm_title = _normalize_title(title)
    stmt = select(KnowledgeItem)
    if project_id:
        stmt = stmt.where(KnowledgeItem.project_id == project_id)
    existing_items = session.exec(stmt).all()

    for it in existing_items:
        if _normalize_title(it.title) == norm_title and norm_title:
            return it.id, it.title

    cand_tokens = _token_set(f"{title} {content}")
    if cand_tokens:
        fts_hits = search_fts(
            session,
            query=title,
            project_id=project_id,
            limit=3,
            filter_stopwords=True,
        )
        for it, _snip in fts_hits:
            it_tokens = _token_set(f"{it.title} {it.content}")
            if not it_tokens:
                continue
            jaccard = len(cand_tokens & it_tokens) / max(1, len(cand_tokens | it_tokens))
            if jaccard >= 0.50:
                return it.id, it.title

    sem_hits = semantic_search(
        session,
        query=f"{title}\n{content}",
        project_id=project_id,
        limit=1,
        min_score=0.82,
    )
    if sem_hits:
        best_item = sem_hits[0][0]
        return best_item.id, best_item.title

    return None, None


def _extract_json_array(raw: str) -> List[dict]:
    if not raw:
        return []
    match = re.search(r"\[[\s\S]*\]", raw)
    if not match:
        return []
    try:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, list):
            return [x for x in parsed if isinstance(x, dict)]
    except Exception:
        return []
    return []


def _heuristic_extract_from_messages(messages: List[Message]) -> List[dict]:
    """
    Extrator deterministico leve (funciona 100% offline mesmo sem Ollama ativo).
    Captura declaracoes claras sobre projetos, preferencias, stack e hardware.
    """
    suggestions: List[dict] = []
    patterns = [
        (
            re.compile(
                r"(?:estou desenvolvendo|criando|trabalhando n[oa]|meu projeto)\s+(?:um projeto chamado\s+|chamado\s+)?([A-Za-z0-9À-ÿ._ -]{2,40})",
                re.IGNORECASE,
            ),
            "memory",
            "projetos",
            "projeto",
            "Projeto identificado",
        ),
        (
            re.compile(
                r"(?:eu prefiro|prefiro usar|costumo usar|minha stack|minha linguagem favorita)\s+([^.!?\n]{4,140})",
                re.IGNORECASE,
            ),
            "preference",
            "preferencias",
            "preferencia, dev",
            "Preferência técnica",
        ),
        (
            re.compile(
                r"(?:decidi|decidimos|vamos usar|definimos)\s+([^.!?\n]{6,160})",
                re.IGNORECASE,
            ),
            "fact",
            "decisoes",
            "decisao, arquitetura",
            "Decisão registrada",
        ),
        (
            re.compile(
                r"(?:meu pc|meu computador|minha placa|meu hardware|uso uma rtx|tenho uma rtx)\s*([^.!?\n]{4,140})",
                re.IGNORECASE,
            ),
            "memory",
            "hardware",
            "hardware, setup",
            "Hardware do usuário",
        ),
    ]

    for msg in messages:
        if msg.role != "user":
            continue
        text = (msg.content or "").strip()
        if len(text) < 12:
            continue
        for regex, stype, cat, tags, prefix in patterns:
            m = regex.search(text)
            if m:
                focus = m.group(1).strip(" .,:;-")
                title = f"{prefix}: {focus[:50]}"
                suggestions.append(
                    {
                        "title": title,
                        "content": text,
                        "suggested_type": stype,
                        "category": cat,
                        "tags": tags,
                        "confidence": 0.78,
                    }
                )
                break
    return suggestions[:5]


def _llm_extract_from_messages(messages: List[Message]) -> List[dict]:
    """Usa o LLM local (Ollama) para extrair fatos duraveis da conversa em JSON estrito."""
    transcript_lines = []
    for m in messages[-12:]:
        role = "USUÁRIO" if m.role == "user" else "J.A.R.B.A.S."
        transcript_lines.append(f"{role}: {(m.content or '')[:600]}")
    transcript = "\n".join(transcript_lines)

    prompt = (
        "Você é o Learning Engine do J.A.R.B.A.S.\n"
        "Analise o trecho de conversa abaixo e extraia SOMENTE informações duráveis que valha a pena "
        "guardar no Segundo Cérebro do usuário (ex.: projetos, tecnologias usadas, preferências, "
        "decisões técnicas, fatos pessoais relevantes ou resumos de temas estudados/pesquisados).\n"
        "Escreva SEMPRE em Português do Brasil. No campo 'content', escreva um resumo bem estruturado "
        "e útil (com fatos-chave, datas, conceitos ou decisões em 2 a 5 frases/tópicos — nunca apenas uma frase genérica).\n"
        "IGNORE saudações e conversa fiada.\n"
        "Retorne APENAS um array JSON válido (ou [] se não houver nada relevante), com até 4 itens no formato:\n"
        '[{"title": "Título curto", "content": "Resumo estruturado e rico em Markdown", '
        '"suggested_type": "fact|memory|note|preference", "category": "general|projetos|tecnologia|ciencia|preferencias|decisoes", '
        '"tags": "tag1, tag2", "confidence": 0.85}]\n\n'
        f"CONVERSA:\n{transcript}"
    )

    try:
        provider = OllamaProvider(base_url=OLLAMA_BASE_URL, model=OLLAMA_MODEL)
        raw = provider.generate_chat_response(
            messages=[{"role": "user", "content": f"CONVERSA:\n{transcript}"}],
            system_prompt=prompt.split("\n\nCONVERSA:")[0],
        )
        if not raw or raw.startswith("Erro"):
            return []
        return _extract_json_array(raw)[:4]
    except Exception:
        return []


def analyze_conversation(
    session: Session,
    conversation_id: str,
) -> List[LearningSuggestion]:
    """Analisa uma conversa e cria sugestoes pendentes no Knowledge Inbox."""
    conv = session.get(Conversation, conversation_id)
    if not conv:
        raise ValueError("Conversa não encontrada.")

    messages = session.exec(
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at.asc())
    ).all()
    if not messages:
        return []

    raw_items = _llm_extract_from_messages(messages)
    if not raw_items:
        raw_items = _heuristic_extract_from_messages(messages)

    # Evitar duplicar sugestoes que ja estao pendentes no Inbox
    existing_pending = {
        _normalize_title(s.title)
        for s in session.exec(
            select(LearningSuggestion).where(LearningSuggestion.status == "pending")
        ).all()
    }

    created: List[LearningSuggestion] = []
    for entry in raw_items:
        title = str(entry.get("title") or "").strip()[:120]
        content = str(entry.get("content") or "").strip()
        if not title or not content:
            continue
        norm = _normalize_title(title)
        if norm in existing_pending:
            continue

        stype = str(entry.get("suggested_type") or "fact").strip().lower()
        if stype not in ("fact", "memory", "note", "preference"):
            stype = "fact"

        cat_name = str(entry.get("category") or "general").strip().lower() or "general"
        tags_str = str(entry.get("tags") or "").strip()
        try:
            conf = max(0.1, min(1.0, float(entry.get("confidence", 0.8))))
        except Exception:
            conf = 0.8

        dup_id, dup_title = find_potential_duplicate(
            session, title=title, content=content, project_id=conv.project_id
        )

        sugg = LearningSuggestion(
            title=title,
            content=content,
            suggested_type=stype,
            category_name=cat_name,
            tags=tags_str,
            confidence=conf,
            source_type="conversation",
            source_id=conversation_id,
            project_id=conv.project_id,
            duplicate_of_id=dup_id,
            duplicate_of_title=dup_title,
            status="pending",
        )
        session.add(sugg)
        existing_pending.add(norm)
        created.append(sugg)

    if created:
        session.commit()
        for s in created:
            session.refresh(s)
    return created


def detect_vault_patterns(session: Session) -> List[LearningSuggestion]:
    """
    Identifica padroes recorrentes no Cofre (ex.: tecnologias/temas presentes em >= 3 itens)
    e sugere registrar como preferencia ou conhecimento consolidado no Inbox.
    """
    tag_links = session.exec(select(KnowledgeTagLink)).all()
    if not tag_links:
        return []

    tag_counts = Counter(tl.tag_id for tl in tag_links)
    tags_by_id = {t.id: t for t in session.exec(select(Tag)).all()}

    existing_titles = {
        _normalize_title(s.title)
        for s in session.exec(select(LearningSuggestion)).all()
    } | {
        _normalize_title(k.title)
        for k in session.exec(select(KnowledgeItem)).all()
    }

    created: List[LearningSuggestion] = []
    for tag_id, count in tag_counts.most_common(5):
        if count < 3:
            continue
        tag = tags_by_id.get(tag_id)
        if not tag:
            continue
        title = f"Padrão recorrente: {tag.name}"
        if _normalize_title(title) in existing_titles:
            continue

        content = (
            f"A tag `#{tag.name}` aparece em **{count} registros** diferentes do seu Cofre. "
            f"Deseja registrar `{tag.name}` como foco principal ou preferência técnica do seu ecossistema?"
        )
        dup_id, dup_title = find_potential_duplicate(session, title, content)

        sugg = LearningSuggestion(
            title=title,
            content=content,
            suggested_type="preference",
            category_name="preferencias",
            tags=f"padrao, {tag.name}",
            confidence=min(0.95, 0.65 + count * 0.05),
            source_type="pattern",
            source_id=tag.id,
            duplicate_of_id=dup_id,
            duplicate_of_title=dup_title,
            status="pending",
        )
        session.add(sugg)
        existing_titles.add(_normalize_title(title))
        created.append(sugg)

    if created:
        session.commit()
        for s in created:
            session.refresh(s)
    return created


def _bg_embed(item_id: str) -> None:
    try:
        with Session(database.engine) as bg:
            it = bg.get(KnowledgeItem, item_id)
            if it:
                index_item_embeddings(bg, it)
    except Exception:
        pass


def approve_suggestion(
    session: Session,
    suggestion: LearningSuggestion,
    title: Optional[str] = None,
    content: Optional[str] = None,
    suggested_type: Optional[str] = None,
    category_name: Optional[str] = None,
    tags: Optional[str] = None,
    project_id: Optional[str] = None,
) -> KnowledgeItem:
    """Promove uma sugestao do Inbox para um KnowledgeItem permanente no Cofre."""
    final_title = (title if title is not None else suggestion.title).strip()
    final_content = (content if content is not None else suggestion.content).strip()
    raw_type = (suggested_type if suggested_type is not None else suggestion.suggested_type).strip().lower()
    item_type = "memory" if raw_type == "preference" else (
        raw_type if raw_type in ("memory", "note", "fact", "document") else "fact"
    )
    final_cat = (category_name if category_name is not None else suggestion.category_name).strip() or "general"
    final_tags = tags if tags is not None else suggestion.tags
    final_proj = project_id if project_id is not None else suggestion.project_id

    cat_id = _sync_category(session, final_cat)
    item = KnowledgeItem(
        title=final_title,
        content=final_content,
        item_type=item_type,
        category_id=cat_id,
        source=f"learning:{suggestion.source_type}",
        importance=7 if raw_type == "preference" else 6,
        project_id=final_proj,
    )
    session.add(item)
    session.commit()
    session.refresh(item)

    if final_tags:
        _sync_tags(session, item.id, final_tags)
    sync_wikilinks(session, item)
    upsert_fts_item(session, item)
    threading.Thread(target=_bg_embed, args=(item.id,), daemon=True).start()

    suggestion.title = final_title
    suggestion.content = final_content
    suggestion.category_name = final_cat
    suggestion.tags = final_tags
    suggestion.status = "approved"
    suggestion.created_knowledge_id = item.id
    suggestion.updated_at = utc_now()
    session.add(suggestion)
    session.commit()
    return item


def merge_suggestion(
    session: Session,
    suggestion: LearningSuggestion,
    target_id: Optional[str] = None,
    additional_content: Optional[str] = None,
) -> KnowledgeItem:
    """Mescla uma sugestao do Inbox em um KnowledgeItem ja existente no Cofre."""
    resolved_target = target_id or suggestion.duplicate_of_id
    if not resolved_target:
        raise ValueError("Nenhum item de destino informado para mesclagem.")

    target = session.get(KnowledgeItem, resolved_target)
    if not target:
        raise ValueError("Item de destino não encontrado no Cofre.")

    addition = (additional_content if additional_content is not None else suggestion.content).strip()
    if addition and addition not in (target.content or ""):
        sep = "\n\n---\n### Atualização (Learning Engine)\n" if target.content else ""
        target.content = f"{target.content or ''}{sep}{addition}"
        target.updated_at = utc_now()
        session.add(target)
        session.commit()
        session.refresh(target)

    if suggestion.tags:
        existing_tags = session.exec(
            select(Tag).join(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == target.id)
        ).all()
        merged_tags = ", ".join(
            {t.name for t in existing_tags}
            | {t.strip() for t in suggestion.tags.split(",") if t.strip()}
        )
        _sync_tags(session, target.id, merged_tags)

    sync_wikilinks(session, target)
    upsert_fts_item(session, target)
    threading.Thread(target=_bg_embed, args=(target.id,), daemon=True).start()

    suggestion.status = "merged"
    suggestion.created_knowledge_id = target.id
    suggestion.updated_at = utc_now()
    session.add(suggestion)
    session.commit()
    return target
