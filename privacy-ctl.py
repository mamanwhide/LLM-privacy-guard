#!/usr/bin/env python3
import argparse
from contextlib import ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlsplit


class ConfigError(ValueError):
    pass


def jsonc_source(text: str) -> str:
    """Blank comments and trailing commas while retaining source offsets."""
    chars = list(text)
    in_string = False
    i = 0
    last_token = None
    trailing_comma = None
    while i < len(text):
        char = text[i]
        if in_string:
            if char == "\\":
                i += 2
                continue
            if char == '"':
                in_string = False
        elif text.startswith(("//", "/*"), i):
            if text[i + 1] == "/":
                end = i + 2
                while end < len(text) and text[end] not in "\r\n":
                    end += 1
            else:
                end = text.find("*/", i + 2)
                if end == -1:
                    raise ConfigError("unterminated block comment")
                end += 2
            for j in range(i, end):
                if chars[j] not in "\r\n":
                    chars[j] = " "
            i = end
            continue
        elif not char.isspace():
            if char in "]}" and trailing_comma is not None:
                chars[trailing_comma] = " "
            trailing_comma = None
            if char == "," and last_token is not None and chars[last_token] not in "[{,:":
                trailing_comma = i
            last_token = i
            in_string = char == '"'
        i += 1
    return "".join(chars)


def next_token(source: str, start: int) -> int:
    while start < len(source) and source[start].isspace():
        start += 1
    return start


def parse_config(text: str):
    source = jsonc_source(text)
    config = json.loads(source)
    if not isinstance(config, dict):
        raise ConfigError("config root must be an object")
    root = next_token(source, 0)
    cursor = next_token(source, root + 1)
    decoder = json.JSONDecoder()
    span = None
    while source[cursor] != "}":
        key, end = decoder.raw_decode(source, cursor)
        colon = next_token(source, end)
        start = next_token(source, colon + 1)
        value, end = decoder.raw_decode(source, start)
        if key == "plugins":
            if span is not None or not isinstance(value, list):
                raise ConfigError("expected one top-level plugins array")
            span = (start, end)
        cursor = next_token(source, end)
        if source[cursor] == ",":
            cursor = next_token(source, cursor + 1)
    return config, span, root


def entry_value(entry):
    if isinstance(entry, list) and entry:
        value = entry[0]
    elif isinstance(entry, dict) and "package" in entry:
        value = entry.get("package")
    else:
        value = entry
    if not isinstance(value, str):
        return None
    if value.startswith("file://"):
        uri = urlsplit(value)
        if uri.netloc not in ("", "localhost") or uri.query or uri.fragment:
            return None
        value = unquote(uri.path)
    return value


def entry_target(entry, config_path: Path) -> Path | None:
    value = entry_value(entry)
    if value is None:
        return None
    return (config_path.parent / value).resolve()


def is_ours(entry, config_path: Path) -> bool:
    return entry_target(entry, config_path) == (config_path.parent / "privacy/privacy-guard").resolve()


def is_legacy_file(entry, config_path: Path) -> bool:
    return entry_target(entry, config_path) == (config_path.parent / "privacy/privacy-guard.ts").resolve()


def atomic_write(path: Path, text: str, mode: int) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as out:
        temporary = Path(out.name)
        try:
            os.fchmod(out.fileno(), mode)
            out.write(text)
            out.flush()
            os.fsync(out.fileno())
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def saved_entries(path: Path, config: Path):
    state = json.loads(path.read_text())
    if not isinstance(state, dict) or state.get("config") != str(config):
        raise ConfigError("saved plugin state does not match this configuration")
    # Earlier versions stored one entry and its index at the top level.
    items = state.get("entries", [state])
    if not isinstance(items, list) or not items:
        raise ConfigError("invalid saved plugin entries")
    previous = -1
    for item in items:
        if not isinstance(item, dict) or not is_ours(item.get("entry"), config):
            raise ConfigError("invalid saved plugin entry")
        index = item.get("index")
        if type(index) is not int or index <= previous:
            raise ConfigError("invalid saved plugin position")
        previous = index
    return items


def toggle(text, config, state, mode, write):
    document, span, root = parse_config(text)
    entries = document.get("plugins", [])
    matches = [
        {"index": i, "entry": entry}
        for i, entry in enumerate(entries)
        if is_ours(entry, config) or is_legacy_file(entry, config)
    ]
    directory_matches = [item for item in matches if is_ours(item["entry"], config)]
    if mode == "disable":
        if not matches:
            return "unchanged"
        indices = {item["index"] for item in matches}
        updated = [entry for i, entry in enumerate(entries) if i not in indices]
    else:
        if directory_matches:
            return "unchanged"
        if matches:
            indices = {item["index"] for item in matches}
            first = min(indices)
            updated = []
            for i, entry in enumerate(entries):
                if i == first:
                    updated.append("./privacy/privacy-guard")
                elif i not in indices:
                    updated.append(entry)
        else:
            updated = list(entries)
            if state and state.exists():
                for item in saved_entries(state, config):
                    updated.insert(item["index"], item["entry"])
            else:
                updated.append("./privacy/privacy-guard")

    rendered = json.dumps(updated, ensure_ascii=False, indent=2).replace("\n", "\n  ")
    if span:
        start, end = span
        result = text[:start] + rendered + text[end:]
    else:
        # Insert before the first property so trailing comments remain attached.
        suffix = "," if document else ""
        insertion = '\n  "plugins": ' + rendered + suffix + "\n"
        result = text[:root + 1] + insertion + text[root + 1:]
    parse_config(result)
    if not write:
        return "would-change"
    if state and mode == "disable":
        state.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        atomic_write(state, json.dumps({"config": str(config), "entries": matches}), 0o600)
    atomic_write(config, result, stat.S_IMODE(config.stat().st_mode))
    if state and mode == "enable":
        state.unlink(missing_ok=True)
    return "changed"


def travel_log_summary() -> str:
    default_dir = os.path.expanduser("~/.local/share/opencode/privacy")
    log = Path(os.environ.get("PRIVACY_TRAVEL_LOG") or (Path(os.environ.get("PRIVACY_LOG_DIR", default_dir)) / "travel-log.jsonl"))
    if not log.is_file():
        return "none"
    try:
        lines = [line for line in log.read_text(errors="replace").splitlines() if line.strip()]
        if not lines:
            return "empty"
        record = json.loads(lines[-1])
        return f"{record.get('ts', '?')} {record.get('event', '?')}"
    except (OSError, ValueError):
        return "unreadable"


def runtime_plugin_loader(source: Path) -> str:
    executable = shutil.which("opencode")
    if not executable:
        return "unverified (opencode not found)"
    try:
        result = subprocess.run(
            [executable, "plugin", "list"],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return f"unverified ({type(exc).__name__})"
    output = (result.stdout or "") + "\n" + (result.stderr or "")
    for line in output.splitlines():
        stripped = line.strip()
        if stripped.startswith("privacy-guard") and str(source) in stripped:
            return "listed"
    if "privacy-guard" in output:
        return "listed"
    return "not-listed"


def main() -> int:
    parser = argparse.ArgumentParser(prog="privacy-ctl.py")
    parser.add_argument("command", choices=["status", "check", "toggle"])
    parser.add_argument("mode", nargs="?", choices=["enable", "disable"])
    parser.add_argument("--config", required=True)
    parser.add_argument("--state")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--runtime", action="store_true")
    args = parser.parse_args()
    try:
        path = Path(args.config).resolve()
        state = None
        if args.state:
            base = Path(args.state)
            digest = hashlib.sha256(str(path).encode()).hexdigest()[:16]
            state = base.with_name(base.name + "." + digest + ".json")
        with ExitStack() as stack:
            if args.write:
                # A directory lock remains valid when the config inode is replaced.
                fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
                stack.callback(os.close, fd)
                fcntl.flock(fd, fcntl.LOCK_EX)
            text = path.read_bytes().decode("utf-8")
            if args.command == "toggle":
                if args.mode is None:
                    raise ConfigError("toggle requires enable or disable")
                # An earlier CLI kept one shared state file. Only consume it
                # for the config it names, and prefer newer per-config state.
                if args.mode == "enable" and state and not state.exists() and base.is_file():
                    legacy = json.loads(base.read_text())
                    if isinstance(legacy, dict) and legacy.get("config") == str(path):
                        state = base
                print(toggle(text, path, state, args.mode, args.write))
            else:
                document, _, _ = parse_config(text)
                entries = document.get("plugins", [])
                legacy_entries = document.get("plugin")
                if args.command == "status":
                    has_directory = any(is_ours(item, path) for item in entries)
                    has_legacy_file = any(is_legacy_file(item, path) for item in entries)
                    if isinstance(legacy_entries, list):
                        has_legacy_file = has_legacy_file or any(
                            is_ours(item, path) or is_legacy_file(item, path)
                            for item in legacy_entries
                        )
                    source = (path.parent / "privacy/privacy-guard").resolve()
                    state = "enabled" if has_directory else ("legacy-file" if has_legacy_file else "disabled")
                    print(f"plugin: {state}")
                    print("plugin_path: ./privacy/privacy-guard")
                    print(f"plugin_dir: {'present' if source.is_dir() else 'missing'}")
                    print(f"plugin_entry: {'present' if (source / 'index.ts').is_file() or (source / 'package.json').is_file() else 'missing'}")
                    if args.runtime:
                        print(f"runtime_loader: {runtime_plugin_loader(source)}")
                        print(f"travel_log_last: {travel_log_summary()}")
                else:
                    print("valid")
        return 0
    except (ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
