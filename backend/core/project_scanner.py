"""
Sprint 8 — Project Scanner & Code Symbol Indexer.
Escaneia repositorios autorizados localmente (100% offline), identifica linguagens,
frameworks, dependencias, estrutura de pastas e indexa funcoes, classes e rotas.
"""
import json
import os
import re
from collections import Counter
from typing import Any, Dict, List, Optional

IGNORE_DIRS = {
    ".git",
    "node_modules",
    "venv",
    "venv_voice",
    ".venv",
    "__pycache__",
    "dist",
    "build",
    ".next",
    ".nuxt",
    "target",
    ".idea",
    ".vscode",
    ".pytest_cache",
    "coverage",
    "bin",
    "obj",
}

EXT_TO_LANG = {
    ".py": "Python",
    ".ts": "TypeScript",
    ".tsx": "TypeScript (React)",
    ".js": "JavaScript",
    ".jsx": "JavaScript (React)",
    ".java": "Java",
    ".rs": "Rust",
    ".go": "Go",
    ".php": "PHP",
    ".cs": "C#",
    ".cpp": "C++",
    ".c": "C",
    ".sql": "SQL",
    ".html": "HTML",
    ".css": "CSS",
    ".scss": "SCSS",
    ".md": "Markdown",
    ".json": "JSON",
    ".yml": "YAML",
    ".yaml": "YAML",
    ".ps1": "PowerShell",
}

CODE_EXTENSIONS = {".py", ".ts", ".tsx", ".js", ".jsx", ".java", ".rs", ".go", ".php"}

# Padroes leves para extracao de simbolos (funcoes, classes, rotas API)
PY_DEF_RE = re.compile(r"^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(", re.MULTILINE)
PY_CLASS_RE = re.compile(r"^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)\b", re.MULTILINE)
PY_ROUTE_RE = re.compile(r"@(?:app|router)\.(get|post|put|patch|delete)\(\s*['\"]([^'\"]+)['\"]")

TS_FUNC_RE = re.compile(
    r"(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(",
    re.MULTILINE,
)
TS_CLASS_RE = re.compile(r"(?:export\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b", re.MULTILINE)
TS_CONST_FN_RE = re.compile(
    r"(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>",
    re.MULTILINE,
)
JAVA_CLASS_RE = re.compile(r"\b(?:class|interface|record)\s+([A-Za-z_][A-Za-z0-9_]*)")


def _extract_symbols_from_file(rel_path: str, ext: str, content: str) -> List[Dict[str, Any]]:
    symbols: List[Dict[str, Any]] = []
    lines = content.splitlines()

    def _line_of(pos: int) -> int:
        return content[:pos].count("\n") + 1

    if ext == ".py":
        for m in PY_CLASS_RE.finditer(content):
            symbols.append({"kind": "class", "name": m.group(1), "file": rel_path, "line": _line_of(m.start())})
        for m in PY_DEF_RE.finditer(content):
            symbols.append({"kind": "function", "name": m.group(1), "file": rel_path, "line": _line_of(m.start())})
        for m in PY_ROUTE_RE.finditer(content):
            symbols.append({
                "kind": "route",
                "name": f"{m.group(1).upper()} {m.group(2)}",
                "file": rel_path,
                "line": _line_of(m.start()),
            })
    elif ext in (".ts", ".tsx", ".js", ".jsx"):
        for m in TS_CLASS_RE.finditer(content):
            symbols.append({"kind": "class", "name": m.group(1), "file": rel_path, "line": _line_of(m.start())})
        for m in TS_FUNC_RE.finditer(content):
            symbols.append({"kind": "function", "name": m.group(1), "file": rel_path, "line": _line_of(m.start())})
        for m in TS_CONST_FN_RE.finditer(content):
            symbols.append({"kind": "function", "name": m.group(1), "file": rel_path, "line": _line_of(m.start())})
    elif ext == ".java":
        for m in JAVA_CLASS_RE.finditer(content):
            symbols.append({"kind": "class", "name": m.group(1), "file": rel_path, "line": _line_of(m.start())})

    # Limita por arquivo gigante
    _ = lines
    return symbols[:80]


def _detect_dependencies_and_frameworks(repo_path: str) -> Dict[str, Any]:
    frameworks = set()
    dependencies: List[str] = []

    # Busca package.json e requirements.txt na raiz e 1 nivel abaixo (ex: frontend/, backend/)
    candidate_dirs = [repo_path]
    try:
        for entry in os.listdir(repo_path):
            sub = os.path.join(repo_path, entry)
            if os.path.isdir(sub) and entry not in IGNORE_DIRS:
                candidate_dirs.append(sub)
    except OSError:
        pass

    for d in candidate_dirs:
        pkg_json = os.path.join(d, "package.json")
        if os.path.isfile(pkg_json):
            try:
                with open(pkg_json, "r", encoding="utf-8", errors="ignore") as f:
                    data = json.load(f)
                deps = {**(data.get("dependencies") or {}), **(data.get("devDependencies") or {})}
                for dep in sorted(deps.keys()):
                    dependencies.append(dep)
                    low = dep.lower()
                    if low == "next":
                        frameworks.add("Next.js")
                    elif low == "react":
                        frameworks.add("React")
                    elif low == "vite":
                        frameworks.add("Vite")
                    elif low == "express":
                        frameworks.add("Express")
                    elif low == "prisma" or low == "@prisma/client":
                        frameworks.add("Prisma")
                    elif low == "tailwindcss":
                        frameworks.add("Tailwind CSS")
                    elif low == "three":
                        frameworks.add("Three.js")
                    elif low == "electron":
                        frameworks.add("Electron")
            except Exception:
                pass

        req_txt = os.path.join(d, "requirements.txt")
        if os.path.isfile(req_txt):
            try:
                with open(req_txt, "r", encoding="utf-8", errors="ignore") as f:
                    for raw in f:
                        line = raw.strip()
                        if not line or line.startswith("#"):
                            continue
                        pkg = re.split(r"[=<>!~\[\s]", line, maxsplit=1)[0].strip()
                        if pkg:
                            dependencies.append(pkg)
                            low = pkg.lower()
                            if low == "fastapi":
                                frameworks.add("FastAPI")
                            elif low == "sqlmodel":
                                frameworks.add("SQLModel")
                            elif low == "django":
                                frameworks.add("Django")
                            elif low == "flask":
                                frameworks.add("Flask")
                            elif low == "pytest":
                                frameworks.add("Pytest")
                            elif low == "uvicorn":
                                frameworks.add("Uvicorn")
            except Exception:
                pass

        if os.path.isfile(os.path.join(d, "Cargo.toml")):
            frameworks.add("Rust / Cargo")
        if os.path.isfile(os.path.join(d, "pom.xml")):
            frameworks.add("Java / Maven")
        if os.path.isfile(os.path.join(d, "docker-compose.yml")) or os.path.isfile(os.path.join(d, "Dockerfile")):
            frameworks.add("Docker")

    # Deduplica preservando ordem
    seen = set()
    unique_deps = []
    for dep in dependencies:
        if dep not in seen:
            seen.add(dep)
            unique_deps.append(dep)

    return {
        "frameworks": sorted(frameworks),
        "dependencies": unique_deps[:60],
    }


def scan_repository(repo_path: str, max_files: int = 800) -> Dict[str, Any]:
    """Escaneia o repositorio e retorna estatisticas, stack, arvore e simbolos."""
    lang_files: Counter = Counter()
    lang_lines: Counter = Counter()
    top_dirs: List[str] = []
    symbols: List[Dict[str, Any]] = []
    total_files = 0
    total_lines = 0

    try:
        top_dirs = sorted(
            e for e in os.listdir(repo_path)
            if os.path.isdir(os.path.join(repo_path, e)) and e not in IGNORE_DIRS
        )
    except OSError:
        top_dirs = []

    for root, dirs, files in os.walk(repo_path):
        dirs[:] = [d for d in sorted(dirs) if d not in IGNORE_DIRS]
        for fname in sorted(files):
            if total_files >= max_files:
                break
            full = os.path.join(root, fname)
            rel = os.path.relpath(full, repo_path).replace("\\", "/")
            _, ext = os.path.splitext(fname.lower())
            lang = EXT_TO_LANG.get(ext)
            total_files += 1

            if lang:
                lang_files[lang] += 1

            if ext in CODE_EXTENSIONS:
                try:
                    if os.path.getsize(full) > 250_000:
                        continue
                    with open(full, "r", encoding="utf-8", errors="ignore") as f:
                        text = f.read()
                    n_lines = text.count("\n") + 1
                    total_lines += n_lines
                    if lang:
                        lang_lines[lang] += n_lines
                    symbols.extend(_extract_symbols_from_file(rel, ext, text))
                except OSError:
                    continue
        if total_files >= max_files:
            break

    stack_info = _detect_dependencies_and_frameworks(repo_path)
    languages = [
        {"name": name, "files": count, "lines": lang_lines.get(name, 0)}
        for name, count in lang_files.most_common(10)
    ]

    return {
        "repo_path": repo_path,
        "total_files": total_files,
        "total_code_lines": total_lines,
        "top_directories": top_dirs,
        "languages": languages,
        "frameworks": stack_info["frameworks"],
        "dependencies": stack_info["dependencies"],
        "total_symbols": len(symbols),
        "symbols": symbols[:400],
    }


def build_architecture_markdown(project_name: str, scan: Dict[str, Any]) -> str:
    """Gera documento Markdown limpo com o Mapa de Arquitetura do repositorio."""
    langs_md = "\n".join(
        f"- **{l['name']}**: {l['files']} arquivo(s) · {l['lines']} linhas"
        for l in scan.get("languages", [])
    ) or "- Nenhuma linguagem detectada"

    fws = ", ".join(scan.get("frameworks", [])) or "Nenhum framework principal detectado"
    dirs_md = "\n".join(f"- `{d}/`" for d in scan.get("top_directories", [])) or "- (raiz)"
    deps_md = ", ".join(f"`{d}`" for d in scan.get("dependencies", [])[:25]) or "Nenhuma"

    routes = [s for s in scan.get("symbols", []) if s["kind"] == "route"][:25]
    routes_md = "\n".join(
        f"- `{r['name']}` (`{r['file']}:{r['line']}`)" for r in routes
    )

    sections = [
        f"# Mapa de Arquitetura — {project_name}",
        f"**Repositório:** `{scan['repo_path']}`  ",
        f"**Arquivos analisados:** {scan['total_files']} · **Linhas de código:** {scan['total_code_lines']} · **Símbolos indexados:** {scan['total_symbols']}",
        f"## Stack & Frameworks\n{fws}",
        f"## Linguagens\n{langs_md}",
        f"## Estrutura Principal\n{dirs_md}",
        f"## Dependências Principais\n{deps_md}",
    ]
    if routes_md:
        sections.append(f"## Rotas de API Detectadas\n{routes_md}")

    return "\n\n".join(sections)


def search_symbols(repo_path: str, query: str, kind: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
    scan = scan_repository(repo_path)
    q = (query or "").strip().lower()
    results = []
    for sym in scan["symbols"]:
        if kind and kind != "all" and sym["kind"] != kind:
            continue
        if q and q not in sym["name"].lower() and q not in sym["file"].lower():
            continue
        results.append(sym)
        if len(results) >= limit:
            break
    return results
