"""Read exact, non-deploying evolution build inputs.

This intentionally accepts only the simple step layout used there. Ambiguous,
missing or non-literal inputs stop CI rather than silently resolving a branch.
An explicit evolution-only emulator pin leaves Pages unchanged.
"""

import re
import sys
from pathlib import Path


def unique(values, name):
    if len(values) != 1:
        raise SystemExit(f"Pages must declare exactly one supported {name}")
    return values[0]


def read_pins(source):
    steps = re.split(r"(?m)^      - ", source)

    def dependency(repo, expected_path):
        step = unique(
            [part for part in steps if re.search(rf"(?m)^          repository: {re.escape(repo)}$", part)],
            repo,
        )
        if not re.match(r"uses: actions/checkout@[0-9a-f]{40}(?: # [^\n]+)?\n", step):
            raise SystemExit(f"Pages must pin the checkout action for {repo}")
        if not re.search(rf"(?m)^          path: {re.escape(expected_path)}$", step):
            raise SystemExit(f"Unexpected checkout path for {repo}")
        ref = unique(re.findall(r"(?m)^          ref:[ \t]*(.*)$", step), f"{repo} ref")
        if not re.fullmatch(r"[0-9a-f]{40}", ref):
            raise SystemExit(f"{repo} ref must be a literal full commit SHA")
        return ref

    def version(action, key):
        step = unique(
            [part for part in steps if re.match(rf"uses: actions/{action}@[0-9a-f]{{40}}(?: # [^\n]+)?\n", part)],
            action,
        )
        raw = unique(re.findall(rf"(?m)^          {key}:[ \t]*(.*)$", step), key)
        plain = raw[1:-1] if raw[:1] in ('"', "'") and raw[-1:] == raw[:1] else raw
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,2}", plain):
            raise SystemExit(f"Unsupported literal {key}")
        return plain

    go = version("setup-go", "go-version")
    if go != "1.24.0":
        raise SystemExit("Pages changed Go from the supported compiler toolchain (1.24.0)")
    playwright = unique(re.findall(r"(?m)^          npm install [^\n]+ playwright@([0-9]+\.[0-9]+\.[0-9]+)$", source),
                        "exact npm Playwright version")
    return {
        "web": dependency("Leonisaurov/apkc-web", "web"),
        "emulator": dependency("Leonisaurov/apkc-emulador", "emulator-ui"),
        "go": go,
        "node": version("setup-node", "node-version"),
        "playwright": playwright,
    }


def evolution_pins(github):
    values = read_pins(github.joinpath("workflows/github-pages.yml").read_text())
    candidate = github / "emulator-evolution-pin.txt"
    if candidate.is_symlink():
        raise SystemExit("Evolution emulator pin must be an ordinary file")
    if candidate.exists():
        if not candidate.is_file():
            raise SystemExit("Evolution emulator pin must be an ordinary file")
        ref = candidate.read_text()
        if not re.fullmatch(r"[0-9a-f]{40}\n", ref):
            raise SystemExit("Evolution emulator pin must be a literal full commit SHA")
        values["emulator"] = ref.rstrip("\n")
    return values


if __name__ == "__main__":
    values = evolution_pins(Path(__file__).resolve().parent.parent)
    for key, value in values.items():
        print(f"{key}={value}")
