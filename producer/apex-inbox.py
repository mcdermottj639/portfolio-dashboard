"""Extract only the public candidate from a privately fetched, pinned Docs response.

Ownership, source review and the unmodified revision must be checked by the
caller. This offline step has no network, repo write or publication authority.
"""
import json
import math
import os
from pathlib import Path
import re
import sys

MAX = 2_000_000
REPO = Path(__file__).resolve().parents[1]


def require(ok):
    if not ok:
        raise ValueError("invalid intake")


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def finite(value):
    number = float(value)
    require(math.isfinite(number))
    return number


def decode(text):
    return json.loads(text, object_pairs_hook=unique, parse_float=finite, parse_constant=finite)


def extract(doc, expected):
    require(expected and doc.get("documentId") == expected and doc.get("revisionId"))
    tabs = doc["tabs"]
    require(len(tabs) == 1 and not tabs[0].get("childTabs"))
    tab = tabs[0].get("documentTab", tabs[0])
    pieces = []
    for i, item in enumerate(tab["body"]["content"]):
        if i == 0 and "sectionBreak" in item:
            continue
        for el in item["paragraph"]["elements"]:
            run = el["textRun"]
            require(not run.get("suggestedInsertionIds") and not run.get("suggestedDeletionIds"))
            pieces.append(run["content"])
    text = "".join(pieces).strip()
    if not text:
        return None
    obj = decode(text)
    require(set(obj) == {"source", "revision", "complete", "publicReviewed",
                         "checksPassed", "heldSymbols", "export"})
    require(obj["source"] == "os/apex-targets")
    require(isinstance(obj["revision"], str) and 0 < len(obj["revision"].strip()) <= 180)
    require(all(obj[k] is True for k in ("complete", "publicReviewed", "checksPassed")))
    held = obj["heldSymbols"]
    require(isinstance(held, list) and len(held) == len(set(held)))
    require(all(re.fullmatch(r"[A-Z][A-Z0-9.\-]{0,11}", s) and s != "IREN" for s in held))
    candidate = obj["export"]
    require(isinstance(candidate, dict) and "heldSymbols" not in candidate)
    levels = candidate["heldLevels"]
    require(isinstance(levels, list))
    covered = {row["sym"] for row in levels}
    require(len(covered) == len(levels) and covered == set(held))
    # A proposed entry can never supply the independent held exit.
    for row in levels:
        require(all(type(row[k]) in (int, float) and math.isfinite(row[k])
                    for k in ("stop", "tp1")) and 0 < row["stop"] < row["tp1"])
    return (json.dumps(candidate, ensure_ascii=False, allow_nan=False, indent=1) + "\n").encode()


def main():
    try:
        source, expected, output = sys.argv[1:]
        src = Path(source).resolve(strict=True)
        dest = Path(output)
        for path in (src, dest.resolve()):
            require(not path.is_relative_to(REPO))
            require(not any((parent / ".git").exists() for parent in path.parents))
        require(src.is_file() and src.stat().st_size <= MAX)
        result = extract(decode(src.read_text(encoding="utf-8")), expected)
        if result is None:
            print("WAITING_SOURCE")
            return 3
        fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(result)
        print("EXTRACTED_NEEDS_VALIDATION")
        return 0
    except Exception:
        print("INTAKE_REJECTED", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
