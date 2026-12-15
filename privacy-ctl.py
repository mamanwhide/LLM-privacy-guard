#!/usr/bin/env python3
import argparse
from contextlib import ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat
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
        if key == "plugin":
            if span is not None or not isinstance(value, list):
                raise ConfigError("expected one top-level plugin array")
            span = (start, end)
        cursor = next_token(source, end)
        if source[cursor] == ",":
            cursor = next_token(source, cursor + 1)
    return config, span, root


def is_ours(entry, config_path: Path) -> bool:
    value = entry[0] if isinstance(entry, list) and entry else entry
    if not isinstance(value, str):
        return False
    base = config_path.parent
    if value.startswith("file://"):
        uri = urlsplit(value)
        if uri.netloc not in ("", "localhost") or uri.query or uri.fragment:
            return False
        value = unquote(uri.path)
    candidate = base / value
    return candidate.resolve() == (base / "privacy/privacy-guard.ts").resolve()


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
    entries = document.get("plugin", [])
    matches = [{"index": i, "entry": entry} for i, entry in enumerate(entries) if is_ours(entry, config)]
    if mode == "disable":
        if not matches:
            return "unchanged"
        indices = {item["index"] for item in matches}
        updated = [entry for i, entry in enumerate(entries) if i not in indices]
    else:
        if matches:
            return "unchanged"
        updated = list(entries)
        if state and state.exists():
            for item in saved_entries(state, config):
                updated.insert(item["index"], item["entry"])
        else:
            updated.append("./privacy/privacy-guard.ts")

    rendered = json.dumps(updated, ensure_ascii=False, indent=2).replace("\n", "\n  ")
    if span:
        start, end = span
        result = text[:start] + rendered + text[end:]
    else:
        # Insert before the first property so trailing comments remain attached.
        suffix = "," if document else ""
        insertion = '\n  "plugin": ' + rendered + suffix + "\n"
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


def main() -> int:
    parser = argparse.ArgumentParser(prog="privacy-ctl.py")
    parser.add_argument("command", choices=["status", "check", "toggle"])
    parser.add_argument("mode", nargs="?", choices=["enable", "disable"])
    parser.add_argument("--config", required=True)
    parser.add_argument("--state")
    parser.add_argument("--write", action="store_true")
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
                entries = document.get("plugin", [])
                if args.command == "status":
                    print("enabled" if any(is_ours(item, path) for item in entries) else "disabled")
                else:
                    print("valid")
        return 0
    except (ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
