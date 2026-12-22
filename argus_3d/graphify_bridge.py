"""
ARGUS 3D Factory Floor — Graphify Knowledge Graph Bridge
Reads, queries, and rebuilds the Graphify knowledge graph in ./graphify-out/
using the locally installed /home/adibx/graphify toolchain.
"""

import json
import subprocess
from collections import Counter, deque
from pathlib import Path
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parent
GRAPH_DIR = ROOT_DIR / "graphify-out"
GRAPH_JSON = GRAPH_DIR / "graph.json"
GRAPH_HTML = GRAPH_DIR / "graph.html"
GRAPH_REPORT = GRAPH_DIR / "GRAPH_REPORT.md"
GRAPHIFY_REPO = Path("/home/adibx/graphify")
UV_GRAPHIFY_PY = Path.home() / ".local" / "share" / "uv" / "tools" / "graphifyy" / "bin" / "python"


def _load_graph_data() -> Dict[str, Any]:
    if not GRAPH_JSON.exists():
        return {}
    return json.loads(GRAPH_JSON.read_text(encoding="utf-8"))


def get_graph_summary() -> Dict[str, Any]:
    data = _load_graph_data()
    if not data:
        return {
            "ok": False,
            "available": False,
            "error": "graphify-out/graph.json not built yet",
        }

    nodes = data.get("nodes", [])
    links = data.get("links", data.get("edges", []))
    deg: Counter = Counter()
    node_map: Dict[str, Dict[str, Any]] = {}
    communities = set()
    for n in nodes:
        nid = str(n.get("id", ""))
        node_map[nid] = n
        if n.get("community") is not None:
            communities.add(n.get("community"))
    for e in links:
        s = str(e.get("source", ""))
        t = str(e.get("target", ""))
        deg[s] += 1
        deg[t] += 1

    top_nodes = []
    for nid, cnt in deg.most_common(12):
        n = node_map.get(nid, {})
        top_nodes.append({
            "id": nid,
            "label": n.get("label") or nid,
            "file": n.get("source_file", ""),
            "community": n.get("community_name") or n.get("community"),
            "degree": cnt,
        })

    report_lines = []
    if GRAPH_REPORT.exists():
        report_lines = [ln for ln in GRAPH_REPORT.read_text(encoding="utf-8").splitlines() if ln.strip()][:18]

    return {
        "ok": True,
        "available": True,
        "repo_path": str(GRAPHIFY_REPO) if GRAPHIFY_REPO.exists() else None,
        "node_count": len(nodes),
        "edge_count": len(links),
        "community_count": len(communities),
        "html_url": "/graphify-out/graph.html" if GRAPH_HTML.exists() else None,
        "top_nodes": top_nodes,
        "report_excerpt": "\n".join(report_lines),
    }


def query_graph(question: str) -> Dict[str, Any]:
    data = _load_graph_data()
    if not data:
        return {"ok": False, "error": "Graph not built yet", "matches": []}

    q = (question or "").strip().lower()
    if not q:
        return get_graph_summary()

    terms = [t for t in q.replace(".", " ").replace("_", " ").split() if len(t) >= 2] or [q]
    nodes = data.get("nodes", [])
    links = data.get("links", data.get("edges", []))
    node_map = {str(n.get("id", "")): n for n in nodes}

    adj: Dict[str, List[Dict[str, str]]] = {}
    for e in links:
        s = str(e.get("source", ""))
        t = str(e.get("target", ""))
        rel = str(e.get("relation", e.get("label", "related")))
        conf = str(e.get("confidence", "EXTRACTED"))
        adj.setdefault(s, []).append({"target": t, "relation": rel, "confidence": conf})
        adj.setdefault(t, []).append({"target": s, "relation": rel, "confidence": conf})

    scored = []
    for n in nodes:
        nid = str(n.get("id", ""))
        hay = " ".join([
            str(n.get("label", "")),
            str(n.get("source_file", "")),
            str(n.get("community_name", "")),
            nid,
        ]).lower()
        score = sum(3 if t == str(n.get("label", "")).lower() else 1 for t in terms if t in hay)
        if score > 0:
            scored.append((score, len(adj.get(nid, [])), nid, n))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    matches = []
    for _, deg_cnt, nid, n in scored[:8]:
        neighbors = []
        q_bfs = deque(adj.get(nid, [])[:8])
        while q_bfs:
            nb = q_bfs.popleft()
            target_node = node_map.get(nb["target"], {})
            neighbors.append({
                "label": target_node.get("label") or nb["target"],
                "relation": nb["relation"],
                "confidence": nb["confidence"],
                "file": target_node.get("source_file", ""),
            })
        matches.append({
            "id": nid,
            "label": n.get("label") or nid,
            "file": n.get("source_file", ""),
            "line": n.get("source_location", ""),
            "degree": deg_cnt,
            "neighbors": neighbors[:6],
        })

    return {
        "ok": True,
        "query": question,
        "matches": matches,
        "total_nodes": len(nodes),
        "total_edges": len(links),
    }


def rebuild_graph() -> Dict[str, Any]:
    py_exe = str(UV_GRAPHIFY_PY) if UV_GRAPHIFY_PY.exists() else "python3"
    script = """
import json
from pathlib import Path
from graphify.detect import detect
from graphify.extract import collect_files, extract
from graphify.build import build_from_json
from graphify.cluster import cluster, score_all
from graphify.analyze import god_nodes, surprising_connections, suggest_questions
from graphify.report import generate
from graphify.export import to_json, to_html

root = Path(%r).resolve()
out_dir = root / "graphify-out"
out_dir.mkdir(parents=True, exist_ok=True)
det = detect(root, extra_excludes=["node_modules", "vendor", "fonts", "graphify-out"])
code_files = []
for f in det["files"].get("code", []):
    p = Path(f)
    code_files.extend(collect_files(p) if p.is_dir() else [p])
ast = extract(code_files, cache_root=root, root=root)
ext = {"nodes": ast["nodes"], "edges": ast["edges"], "hyperedges": [], "input_tokens": 0, "output_tokens": 0}
G = build_from_json(ext, root=str(root), directed=False)
communities = cluster(G)
cohesion = score_all(G, communities)
gods = god_nodes(G)
surprises = surprising_connections(G, communities)
labels = {cid: f"Subsystem {cid}" for cid in communities}
questions = suggest_questions(G, communities, labels)
to_json(G, communities, str(out_dir / "graph.json"), force=True, community_labels=labels)
report = generate(G, communities, cohesion, labels, gods, surprises, det, {"input": 0, "output": 0}, str(root), suggested_questions=questions)
(out_dir / "GRAPH_REPORT.md").write_text(report, encoding="utf-8")
to_html(G, communities, str(out_dir / "graph.html"), community_labels=labels)
print("OK", G.number_of_nodes(), G.number_of_edges(), len(communities))
""" % str(ROOT_DIR)

    proc = subprocess.run([py_exe, "-c", script], capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        return {"ok": False, "error": proc.stderr.strip() or proc.stdout.strip()}
    summary = get_graph_summary()
    summary["rebuilt"] = True
    return summary


if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == "rebuild":
        print(json.dumps(rebuild_graph(), indent=2))
    else:
        print(json.dumps(get_graph_summary(), indent=2))
