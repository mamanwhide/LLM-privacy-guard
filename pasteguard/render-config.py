#!/usr/bin/env python3
import os
import yaml
from pathlib import Path

BASE = Path(__file__).resolve().parent
LOCAL = BASE / "denylist.local.yaml"
SOURCES = {
    "deepseek": BASE / "config.deepseek.yaml",
    "experimental": BASE / "config.yaml",
    "opencode": BASE / "config.opencode.yaml",
    "openai": BASE / "config.openai.yaml",
    "openrouter": BASE / "config.openrouter.yaml",
}

local_entries = []
if LOCAL.exists():
    local = yaml.safe_load(LOCAL.read_text()) or {}
    local_entries = local.get("denylist") or []

for name, source in SOURCES.items():
    data = yaml.safe_load(source.read_text()) or {}
    masking = data.setdefault("masking", {})
    denylist = masking.setdefault("denylist", []) or []
    seen = {
        (str(entry.get("pattern")), str(entry.get("type")), bool(entry.get("regex")))
        for entry in denylist
        if isinstance(entry, dict)
    }
    for entry in local_entries:
        key = (str(entry.get("pattern")), str(entry.get("type")), bool(entry.get("regex")))
        if key not in seen:
            denylist.append(entry)
            seen.add(key)
    masking["denylist"] = denylist
    target = BASE / f"config.{name}.runtime.yaml"
    target.write_text(yaml.safe_dump(data, sort_keys=False, allow_unicode=True))
    os.chmod(target, 0o640)
    print(f"rendered {target.name}: denylist={len(denylist)}")
