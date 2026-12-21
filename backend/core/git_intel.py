"""
Sprint 8 — Integracao Git 100% Local (sem depender do GitHub).
Consulta branch, status, historico de commits, diff e sugere mensagens de commit semantico.
"""
import os
import shutil
import subprocess
from typing import Any, Dict, List, Optional

from config import OLLAMA_BASE_URL, OLLAMA_MODEL
from core.ai.provider import OllamaProvider


def _find_git_exe() -> Optional[str]:
    found = shutil.which("git")
    if found:
        return found
    for cand in (
        r"C:\Program Files\Git\cmd\git.exe",
        r"C:\Program Files\Git\bin\git.exe",
    ):
        if os.path.isfile(cand):
            return cand
    return None


def _run_git(repo_path: str, args: List[str], timeout: int = 8) -> subprocess.CompletedProcess:
    git_exe = _find_git_exe()
    if not git_exe:
        raise RuntimeError("Git não encontrado no sistema.")
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return subprocess.run(
        [git_exe] + args,
        cwd=repo_path,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=creation_flags,
    )


def get_git_overview(repo_path: str) -> Dict[str, Any]:
    """Retorna branch, arquivos modificados, ultimos commits e diff --stat do repositorio local."""
    if not os.path.isdir(os.path.join(repo_path, ".git")):
        return {
            "is_git_repo": False,
            "branch": None,
            "changed_files": [],
            "commits": [],
            "diff_stat": "",
        }

    branch_res = _run_git(repo_path, ["branch", "--show-current"])
    branch = branch_res.stdout.strip() or "HEAD"

    status_res = _run_git(repo_path, ["status", "--short"])
    changed_files = []
    for line in status_res.stdout.splitlines():
        if len(line) >= 4:
            changed_files.append({"status": line[:2].strip(), "file": line[3:].strip()})

    log_res = _run_git(
        repo_path,
        ["log", "-n", "15", "--pretty=format:%h|%an|%ar|%s"],
    )
    commits = []
    for line in log_res.stdout.splitlines():
        parts = line.split("|", 3)
        if len(parts) == 4:
            commits.append(
                {
                    "hash": parts[0],
                    "author": parts[1],
                    "date": parts[2],
                    "message": parts[3],
                }
            )

    diff_stat = _run_git(repo_path, ["diff", "--stat"]).stdout.strip()
    return {
        "is_git_repo": True,
        "branch": branch,
        "changed_files": changed_files[:80],
        "commits": commits,
        "diff_stat": diff_stat[:3000],
    }


def suggest_semantic_commit(repo_path: str) -> Dict[str, Any]:
    """Analisa o diff/status local e sugere uma mensagem de commit semantica."""
    overview = get_git_overview(repo_path)
    if not overview["is_git_repo"]:
        raise ValueError("A pasta vinculada não é um repositório Git.")

    if not overview["changed_files"]:
        return {
            "suggestion": "chore: working tree clean (nenhuma alteração pendente)",
            "changed_count": 0,
            "source": "heuristic",
        }

    diff_res = _run_git(repo_path, ["diff", "--unified=1"])
    diff_snippet = (diff_res.stdout or "")[:3500]
    files_list = ", ".join(f["file"] for f in overview["changed_files"][:12])

    try:
        provider = OllamaProvider(base_url=OLLAMA_BASE_URL, model=OLLAMA_MODEL)
        resp = provider.generate_chat_response(
            messages=[
                {
                    "role": "user",
                    "content": f"ARQUIVOS ALTERADOS: {files_list}\n\nDIFF:\n{diff_snippet}",
                }
            ],
            system_prompt=(
                "Gere APENAS uma linha de mensagem de commit no padrão Conventional Commits "
                "(ex: feat(scope): descrição curta em português), sem explicações extras, sem aspas e sem markdown."
            ),
        )
        if resp and not resp.startswith(("Erro", "O Ollama")):
            first_line = resp.strip().splitlines()[0].strip("`\"' ")
            if first_line:
                return {
                    "suggestion": first_line[:120],
                    "changed_count": len(overview["changed_files"]),
                    "source": "ollama",
                }
    except Exception:
        pass

    # Fallback deterministico 100% offline
    areas = sorted({f["file"].split("/")[0] for f in overview["changed_files"][:6]})
    scope = areas[0] if len(areas) == 1 else "project"
    return {
        "suggestion": f"feat({scope}): atualizar {len(overview['changed_files'])} arquivo(s) ({files_list[:60]})",
        "changed_count": len(overview["changed_files"]),
        "source": "heuristic",
    }
