# Graph Report - jarvis_3d  (2026-12-22)

## Corpus Check
- Corpus is ~33,392 words - fits in a single context window. You may not need a graph.

## Summary
- 210 nodes · 420 edges · 13 communities (6 shown, 7 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 10 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Subsystem 0
- Subsystem 1
- Subsystem 2
- Subsystem 3
- Subsystem 4
- Subsystem 5
- Subsystem 6
- Subsystem 11

## God Nodes (most connected - your core abstractions)
1. `FactoryEngine` - 47 edges
2. `FactoryScene` - 35 edges
3. `renderAll()` - 16 edges
4. `renderLeftDrawer()` - 15 edges
5. `FactoryAudio` - 13 edges
6. `syncNavAria()` - 10 edges
7. `closeLeftPanel()` - 10 edges
8. `send_real_smtp_mail()` - 10 edges
9. `Argus3DHandler` - 7 edges
10. `escapeHtml()` - 6 edges

## Surprising Connections (you probably didn't know these)
- None detected - all connections are within the same source files.

## Import Cycles
- None detected.

## Communities (13 total, 7 thin omitted)

### Community 0 - "Subsystem 0"
Cohesion: 0.08
Nodes (14): get_graph_summary(), _load_graph_data(), query_graph(), rebuild_graph(), Argus3DHandler, build_email_bodies(), load_env_file(), load_smtp_settings() (+6 more)

### Community 1 - "Subsystem 1"
Cohesion: 0.10
Nodes (8): createBillboardLabel(), drawGateDisplayCanvas(), drawPlateCanvas(), easeInOutCubic(), FactoryScene, makeBeltTexture(), makeFloorTexture(), makeRadialAOTexture()

### Community 2 - "Subsystem 2"
Cohesion: 0.16
Nodes (28): buildMachinePanelDOM(), closeLeftPanel(), escapeHtml(), inspectImageDataUrl(), makeSyntheticTestFrame(), openMachinePanel(), probeVisionStatus(), renderAll() (+20 more)

### Community 5 - "Subsystem 5"
Cohesion: 0.21
Nodes (6): canonicalPayload(), computePolylineMeta(), evaluateSensor(), evaluateTemperature(), nowTimestamp(), samplePolyline()

### Community 6 - "Subsystem 6"
Cohesion: 0.17
Nodes (12): author, dependencies, three@^0.187.0, description, keywords, license, main, name (+4 more)

### Community 11 - "Subsystem 11"
Cohesion: 0.83
Nodes (3): rotr(), sha256Hex(), sha256Sync()

## Knowledge Gaps
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `FactoryEngine` connect `Subsystem 3` to `Subsystem 5`, `Subsystem 7`, `Subsystem 8`, `Subsystem 9`, `Subsystem 10`?**
  _High betweenness centrality (0.052) - this node is a cross-community bridge._
- **Should `Subsystem 0` be split into smaller, more focused modules?**
  _Cohesion score 0.07624113475177305 - nodes in this community are weakly interconnected._
- **Should `Subsystem 1` be split into smaller, more focused modules?**
  _Cohesion score 0.09830866807610994 - nodes in this community are weakly interconnected._