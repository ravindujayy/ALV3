#!/usr/bin/env python3
"""Read-only bridge into the cloned HKUDS/Vibe-Trading repository.

Uses only the Python standard library (ast, json, pathlib, importlib.util) so
it runs cleanly even before heavy scientific/FastAPI dependencies are installed.
All source reads are strictly confined inside vendor/vibe-trading/.
"""

from __future__ import annotations

import ast
import importlib.util
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
VENDOR_ROOT = REPO_ROOT / "vendor" / "vibe-trading"
AGENT_DIR = VENDOR_ROOT / "agent"
ZOO_DIR = AGENT_DIR / "src" / "factors" / "zoo"
SKILLS_DIR = AGENT_DIR / "src" / "skills"
ENGINES_DIR = AGENT_DIR / "backtest" / "engines"
LOADERS_DIR = AGENT_DIR / "backtest" / "loaders"

VALID_ID_RE = re.compile(r"^[a-z][a-z0-9]+_[a-z0-9_]{1,64}$")
VALID_ZOOS = ("alpha101", "gtja191", "qlib158", "academic", "fundamental")

OPTIONAL_DEPS = (
    "numpy",
    "pandas",
    "scipy",
    "sklearn",
    "fastapi",
    "uvicorn",
    "pydantic",
    "httpx",
    "ccxt",
    "yfinance",
    "duckdb",
    "langchain_core",
    "langchain_openai",
    "fastmcp",
    "weasyprint",
    "reportlab",
)


def _safe_literal_assign(tree: ast.AST, target_name: str) -> Any:
    for node in tree.body if isinstance(tree, ast.Module) else []:
        if isinstance(node, ast.Assign):
            for tgt in node.targets:
                if isinstance(tgt, ast.Name) and tgt.id == target_name:
                    try:
                        return ast.literal_eval(node.value)
                    except Exception:
                        return None
        elif isinstance(node, ast.AnnAssign):
            if isinstance(node.target, ast.Name) and node.target.id == target_name and node.value is not None:
                try:
                    return ast.literal_eval(node.value)
                except Exception:
                    return None
    return None


def _extract_docstring_summary(tree: ast.AST) -> str:
    if isinstance(tree, ast.Module):
        doc = ast.get_docstring(tree)
        if doc:
            lines = [ln.strip() for ln in doc.splitlines() if ln.strip()]
            return " ".join(lines[:3])[:360]
    return ""


def _parse_alpha_file(path: Path, zoo: str) -> dict[str, Any] | None:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(text, filename=str(path))
    except Exception:
        return None
    meta = _safe_literal_assign(tree, "__alpha_meta__")
    if not isinstance(meta, dict):
        return None
    alpha_id = str(meta.get("id") or _safe_literal_assign(tree, "ALPHA_ID") or f"{zoo}_{path.stem}")
    return {
        "id": alpha_id,
        "zoo": zoo,
        "file": path.name,
        "relativePath": str(path.relative_to(VENDOR_ROOT)),
        "nickname": meta.get("nickname"),
        "theme": list(meta.get("theme") or []),
        "formulaLatex": str(meta.get("formula_latex") or ""),
        "columnsRequired": list(meta.get("columns_required") or []),
        "extrasRequired": list(meta.get("extras_required") or []),
        "requiresSector": bool(meta.get("requires_sector", False)),
        "universe": list(meta.get("universe") or []),
        "frequency": list(meta.get("frequency") or []),
        "decayHorizon": int(meta.get("decay_horizon") or 0),
        "minWarmupBars": int(meta.get("min_warmup_bars") or 0),
        "notes": str(meta.get("notes") or "")[:300],
        "summary": _extract_docstring_summary(tree),
    }


def _check_dependencies() -> dict[str, Any]:
    installed: list[str] = []
    missing: list[str] = []
    for pkg in OPTIONAL_DEPS:
        if importlib.util.find_spec(pkg) is not None:
            installed.append(pkg)
        else:
            missing.append(pkg)
    return {
        "pythonVersion": sys.version.split()[0],
        "pythonExecutable": sys.executable,
        "pipAvailable": importlib.util.find_spec("pip") is not None,
        "installedPackages": installed,
        "missingPackages": missing,
        "fastApiReady": all(p in installed for p in ("fastapi", "uvicorn", "pandas", "numpy", "pydantic")),
    }


def cmd_status() -> dict[str, Any]:
    installed = VENDOR_ROOT.is_dir() and AGENT_DIR.is_dir()
    zoo_counts: dict[str, int] = {}
    if ZOO_DIR.is_dir():
        for zoo in VALID_ZOOS:
            d = ZOO_DIR / zoo
            zoo_counts[zoo] = (
                len([p for p in d.glob("*.py") if p.name != "__init__.py"]) if d.is_dir() else 0
            )
    engines = (
        sorted(p.stem for p in ENGINES_DIR.glob("*.py") if not p.name.startswith("_"))
        if ENGINES_DIR.is_dir()
        else []
    )
    loaders = (
        sorted(p.stem for p in LOADERS_DIR.glob("*.py") if not p.name.startswith("_"))
        if LOADERS_DIR.is_dir()
        else []
    )
    skills = (
        sorted(p.name for p in SKILLS_DIR.iterdir() if p.is_dir() and (p / "SKILL.md").is_file())
        if SKILLS_DIR.is_dir()
        else []
    )
    return {
        "repoInstalled": installed,
        "vendorPath": str(VENDOR_ROOT.relative_to(REPO_ROOT)) if installed else None,
        "upstreamUrl": "https://github.com/HKUDS/Vibe-Trading",
        "version": _read_version(),
        "totalAlphas": sum(zoo_counts.values()),
        "zooCounts": zoo_counts,
        "engineCount": len(engines),
        "loaderCount": len(loaders),
        "skillCount": len(skills),
        "engines": engines,
        "loaders": loaders,
        "skills": skills,
        "runtime": _check_dependencies(),
    }


def _read_version() -> str:
    pyproject = VENDOR_ROOT / "pyproject.toml"
    if not pyproject.is_file():
        return "unknown"
    text = pyproject.read_text(encoding="utf-8", errors="replace")
    m = re.search(r'^version\s*=\s*"([^"]+)"', text, re.MULTILINE)
    return m.group(1) if m else "unknown"


def cmd_alphas(args: dict[str, Any]) -> dict[str, Any]:
    zoo_filter = str(args.get("zoo") or "").strip().lower()
    theme_filter = str(args.get("theme") or "").strip().lower()
    universe_filter = str(args.get("universe") or "").strip().lower()
    query = str(args.get("q") or "").strip().lower()
    limit = max(1, min(500, int(args.get("limit") or 120)))
    offset = max(0, int(args.get("offset") or 0))

    items: list[dict[str, Any]] = []
    zoos = (zoo_filter,) if zoo_filter in VALID_ZOOS else VALID_ZOOS
    for zoo in zoos:
        d = ZOO_DIR / zoo
        if not d.is_dir():
            continue
        for path in sorted(d.glob("*.py")):
            if path.name == "__init__.py":
                continue
            parsed = _parse_alpha_file(path, zoo)
            if not parsed:
                continue
            if theme_filter and theme_filter not in [t.lower() for t in parsed["theme"]]:
                continue
            if universe_filter and universe_filter not in [u.lower() for u in parsed["universe"]]:
                continue
            if query:
                hay = " ".join(
                    [
                        parsed["id"],
                        str(parsed.get("nickname") or ""),
                        parsed["formulaLatex"],
                        " ".join(parsed["theme"]),
                        parsed["summary"],
                    ]
                ).lower()
                if query not in hay:
                    continue
            items.append(parsed)

    total = len(items)
    sliced = items[offset : offset + limit]
    return {"total": total, "offset": offset, "limit": limit, "alphas": sliced}


def cmd_alpha_source(args: dict[str, Any]) -> dict[str, Any]:
    alpha_id = str(args.get("alphaId") or "").strip()
    if not VALID_ID_RE.match(alpha_id):
        raise ValueError("Invalid alpha identifier.")
    zoo_root = ZOO_DIR.resolve()
    for zoo in VALID_ZOOS:
        d = zoo_root / zoo
        if not d.is_dir():
            continue
        for path in sorted(d.glob("*.py")):
            if path.name == "__init__.py":
                continue
            resolved = path.resolve()
            if zoo_root not in resolved.parents:
                continue
            parsed = _parse_alpha_file(resolved, zoo)
            if parsed and parsed["id"] == alpha_id:
                source = resolved.read_text(encoding="utf-8", errors="replace")
                return {"alpha": parsed, "sourceCode": source[:24000]}
    raise KeyError(f"Alpha '{alpha_id}' not found in vendor/vibe-trading.")


def _parse_skill_md(path: Path) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8", errors="replace")
    name = path.parent.name
    description = ""
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) >= 3:
            front = parts[1]
            m_name = re.search(r"^name:\s*(.+)$", front, re.MULTILINE)
            m_desc = re.search(r"^description:\s*(.+)$", front, re.MULTILINE)
            if m_name:
                name = m_name.group(1).strip().strip('"\'')
            if m_desc:
                description = m_desc.group(1).strip().strip('"\'')
    if not description:
        for ln in text.splitlines():
            s = ln.strip()
            if s and not s.startswith("#") and not s.startswith("---"):
                description = s[:220]
                break
    return {
        "slug": path.parent.name,
        "name": name,
        "description": description[:280],
        "relativePath": str(path.relative_to(VENDOR_ROOT)),
    }


def cmd_skills() -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    if SKILLS_DIR.is_dir():
        for d in sorted(SKILLS_DIR.iterdir()):
            skill_md = d / "SKILL.md"
            if d.is_dir() and skill_md.is_file():
                items.append(_parse_skill_md(skill_md))
    return {"total": len(items), "skills": items}


def cmd_skill_detail(args: dict[str, Any]) -> dict[str, Any]:
    slug = str(args.get("slug") or "").strip()
    if not re.match(r"^[a-z0-9][a-z0-9_-]{0,63}$", slug):
        raise ValueError("Invalid skill slug.")
    skills_root = SKILLS_DIR.resolve()
    target = (skills_root / slug / "SKILL.md").resolve()
    if skills_root not in target.parents or not target.is_file():
        raise KeyError(f"Skill '{slug}' not found in vendor/vibe-trading.")
    meta = _parse_skill_md(target)
    content = target.read_text(encoding="utf-8", errors="replace")[:32000]
    return {"skill": meta, "content": content}


def cmd_alpha_stats() -> dict[str, Any]:
    theme_counts: dict[str, int] = {}
    universe_counts: dict[str, int] = {}
    freq_counts: dict[str, int] = {}
    zoo_counts: dict[str, int] = {}
    total = 0
    for zoo in VALID_ZOOS:
        d = ZOO_DIR / zoo
        if not d.is_dir():
            continue
        count = 0
        for path in sorted(d.glob("*.py")):
            if path.name == "__init__.py":
                continue
            parsed = _parse_alpha_file(path, zoo)
            if not parsed:
                continue
            count += 1
            total += 1
            for t in parsed["theme"]:
                theme_counts[t] = theme_counts.get(t, 0) + 1
            for u in parsed["universe"]:
                universe_counts[u] = universe_counts.get(u, 0) + 1
            for f in parsed["frequency"]:
                freq_counts[f] = freq_counts.get(f, 0) + 1
        zoo_counts[zoo] = count
    return {
        "total": total,
        "zooCounts": zoo_counts,
        "topThemes": sorted(theme_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:20],
        "universes": sorted(universe_counts.items(), key=lambda kv: (-kv[1], kv[0])),
        "frequencies": sorted(freq_counts.items(), key=lambda kv: (-kv[1], kv[0])),
    }


def cmd_api_routes() -> dict[str, Any]:
    api_dir = VENDOR_ROOT / "agent" / "src" / "api"
    modules: list[dict[str, Any]] = []
    route_re = re.compile(r'@(?:router|app)\.(get|post|put|patch|delete)\(\s*["\']([^"\']+)["\']')
    if api_dir.is_dir():
        for py in sorted(api_dir.glob("*_routes.py")):
            text = py.read_text(encoding="utf-8", errors="replace")
            routes = [
                {"method": m.group(1).upper(), "path": m.group(2)}
                for m in route_re.finditer(text)
            ]
            if routes:
                modules.append({"module": py.stem, "count": len(routes), "routes": routes[:30]})
    return {
        "moduleCount": len(modules),
        "totalRoutes": sum(m["count"] for m in modules),
        "modules": modules,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "Missing command"}))
        return 1
    cmd = sys.argv[1]
    payload: dict[str, Any] = {}
    if len(sys.argv) >= 3:
        payload = json.loads(sys.argv[2])
    try:
        if cmd == "status":
            out = cmd_status()
        elif cmd == "alphas":
            out = cmd_alphas(payload)
        elif cmd == "alpha_source":
            out = cmd_alpha_source(payload)
        elif cmd == "alpha_stats":
            out = cmd_alpha_stats()
        elif cmd == "skills":
            out = cmd_skills()
        elif cmd == "skill_detail":
            out = cmd_skill_detail(payload)
        elif cmd == "api_routes":
            out = cmd_api_routes()
        else:
            raise ValueError(f"Unknown command: {cmd}")
        print(json.dumps({"ok": True, "data": out}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
