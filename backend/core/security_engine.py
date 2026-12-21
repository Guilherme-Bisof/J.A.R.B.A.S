"""
Sprint 7 — Security Engine (Permissoes por nivel 1-4, Whitelist, Kill Switch e Audit Log).
Regra central: a IA interpreta a intencao, mas o Security Engine decide se a acao e permitida.
"""
import os
from typing import List, Optional, Tuple
from sqlmodel import Session, select

from models import AuditLog, AuthorizedApp, AuthorizedPath, SecuritySetting, utc_now

DEFAULT_APPS = [
    ("vscode", "VS Code", "code", 1),
    ("chrome", "Google Chrome", "chrome", 1),
    ("explorer", "Windows Explorer", "explorer.exe", 1),
    ("notepad", "Bloco de Notas", "notepad.exe", 1),
    ("calc", "Calculadora", "calc.exe", 1),
    ("terminal", "Windows Terminal", "wt.exe", 2),
]


def ensure_security_defaults(session: Session) -> None:
    """Inicializa configuracoes padrao seguras (kill switch desligado + whitelist basica)."""
    ks = session.get(SecuritySetting, "kill_switch")
    if not ks:
        session.add(SecuritySetting(key="kill_switch", value="false"))

    existing_apps = {a.alias for a in session.exec(select(AuthorizedApp)).all()}
    for alias, display_name, cmd, risk in DEFAULT_APPS:
        if alias not in existing_apps:
            session.add(
                AuthorizedApp(
                    alias=alias,
                    display_name=display_name,
                    command=cmd,
                    risk_level=risk,
                )
            )

    existing_paths = session.exec(select(AuthorizedPath)).all()
    if not existing_paths:
        # Autoriza por padrao apenas a pasta raiz do workspace/projetos do usuario
        project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
        parent_projects = os.path.dirname(project_root)
        default_dir = parent_projects if os.path.isdir(parent_projects) else project_root
        session.add(
            AuthorizedPath(
                path=os.path.realpath(default_dir),
                label="Pasta de Projetos",
                access_mode="read_open",
            )
        )

    session.commit()


def is_kill_switch_active(session: Session) -> bool:
    setting = session.get(SecuritySetting, "kill_switch")
    return bool(setting and setting.value.lower() == "true")


def set_kill_switch(session: Session, active: bool) -> bool:
    setting = session.get(SecuritySetting, "kill_switch")
    val = "true" if active else "false"
    if not setting:
        session.add(SecuritySetting(key="kill_switch", value=val))
    else:
        setting.value = val
        setting.updated_at = utc_now()
        session.add(setting)
    session.commit()
    record_audit(
        session,
        action="kill_switch",
        target=val,
        risk_level=4,
        status="allowed",
        details="Kill switch de automações alterado pelo usuário.",
    )
    return active


def record_audit(
    session: Session,
    action: str,
    target: str,
    risk_level: int,
    status: str,
    details: str = "",
) -> AuditLog:
    entry = AuditLog(
        action=action,
        target=target[:400],
        risk_level=risk_level,
        status=status,
        details=details[:500],
    )
    session.add(entry)
    session.commit()
    session.refresh(entry)
    return entry


def check_kill_switch(session: Session, action: str, target: str, risk_level: int) -> None:
    if is_kill_switch_active(session):
        record_audit(
            session,
            action=action,
            target=target,
            risk_level=risk_level,
            status="blocked",
            details="Bloqueado pelo Kill Switch de emergência.",
        )
        raise PermissionError("Ação bloqueada: Kill Switch de automações está ATIVO.")


def validate_authorized_path(
    session: Session,
    requested_path: str,
    action: str = "list_dir",
    risk_level: int = 1,
) -> str:
    """
    Valida que o caminho solicitado esta estritamente dentro de uma pasta autorizada.
    Bloqueia path traversal (..) e qualquer diretorio fora da whitelist.
    """
    ensure_security_defaults(session)
    check_kill_switch(session, action, requested_path, risk_level)

    if not requested_path or not requested_path.strip():
        record_audit(session, action, "", risk_level, "blocked", "Caminho vazio.")
        raise PermissionError("Caminho não informado.")

    real_target = os.path.realpath(requested_path.strip())
    allowed_rows: List[AuthorizedPath] = session.exec(select(AuthorizedPath)).all()

    for row in allowed_rows:
        real_allowed = os.path.realpath(row.path)
        try:
            common = os.path.commonpath([real_allowed, real_target])
        except ValueError:
            # Drives diferentes no Windows (ex: C: vs D:)
            continue
        if common == real_allowed:
            return real_target

    record_audit(
        session,
        action=action,
        target=real_target,
        risk_level=risk_level,
        status="blocked",
        details="Caminho fora da lista de pastas autorizadas.",
    )
    raise PermissionError(
        f"Acesso negado pelo Security Engine: '{requested_path}' não está em uma pasta autorizada."
    )


def validate_authorized_app(
    session: Session,
    app_alias: str,
) -> AuthorizedApp:
    """Valida se o aplicativo solicitado existe na whitelist do Security Engine."""
    ensure_security_defaults(session)
    alias_clean = (app_alias or "").strip().lower()
    check_kill_switch(session, "open_app", alias_clean, 1)

    app = session.exec(
        select(AuthorizedApp).where(AuthorizedApp.alias == alias_clean)
    ).first()
    if not app:
        record_audit(
            session,
            action="open_app",
            target=alias_clean,
            risk_level=2,
            status="blocked",
            details="Programa não está na lista de aplicativos autorizados.",
        )
        raise PermissionError(
            f"Acesso negado pelo Security Engine: aplicativo '{app_alias}' não autorizado."
        )
    return app
