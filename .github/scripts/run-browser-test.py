#!/usr/bin/env python3
"""Bound and label a single Linux CI Node test; never changes its arguments or env."""
import argparse
import ctypes
import datetime
import os
import signal
import subprocess
import sys
import time


class Interrupted(Exception):
    def __init__(self, sig):
        self.sig = sig


def utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def children():
    # The supervisor is a subreaper: detached Chromium children are adopted
    # here if their Node parent dies. Only signal our own direct children.
    own = os.getpid()
    try:
        with open(f"/proc/self/task/{own}/children", encoding="ascii") as f:
            return [int(x) for x in f.read().split()]
    except FileNotFoundError:
        # Some Linux kernels omit task/children. Read only process stat PPIDs,
        # never command lines or environment, and still target our children.
        direct = []
        with os.scandir("/proc") as entries:
            for entry in entries:
                if not entry.name.isdecimal():
                    continue
                try:
                    with open(f"/proc/{entry.name}/stat", encoding="utf-8") as f:
                        fields = f.read().rsplit(")", 1)[1].split()
                    if int(fields[1]) == own:
                        direct.append(int(entry.name))
                except (FileNotFoundError, ProcessLookupError, PermissionError, ValueError, IndexError):
                    pass
        return direct


def send(pid, sig, group=False):
    try:
        (os.killpg if group else os.kill)(pid, sig)
    except ProcessLookupError:
        pass


def cleanup(proc, grace):
    root_pid = proc.pid if proc is not None else None
    started = time.monotonic()
    while True:
        live = proc is not None and proc.poll() is None
        adopted = [p for p in children() if p != root_pid]
        for pid in adopted:
            try:
                os.waitpid(pid, os.WNOHANG)
            except ChildProcessError:
                pass
        adopted = [p for p in children() if p != root_pid]
        if not live and not adopted:
            return True
        elapsed = time.monotonic() - started
        sig = signal.SIGTERM if elapsed < grace else signal.SIGKILL
        if live:
            send(root_pid, sig, group=True)
        for pid in adopted:
            # Detached browser group leaders can have grandchildren. The PID
            # is still our child (not reaped/reused); don't signal other groups.
            try:
                if os.getpgid(pid) == pid:
                    send(pid, sig, group=True)
            except ProcessLookupError:
                pass
            send(pid, sig)
        if elapsed > grace + 5:
            return False
        time.sleep(0.05)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seconds", type=float, default=900)
    p.add_argument("--grace", type=float, default=10)
    p.add_argument("command", nargs=argparse.REMAINDER)
    opt = p.parse_args()
    command = opt.command
    if command[:1] == ["--"]:
        command = command[1:]
    if not command or command[0] != "node" or len(command) < 2:
        p.error("expected: node [options] test script [arguments]")
    if not (0 < opt.seconds <= 3600 and 0 < opt.grace <= 60):
        p.error("invalid watchdog duration")
    name = next((x for x in command[1:] if x.endswith((".cjs", ".mjs", ".js"))), command[1])
    profile = "touch" if os.environ.get("APKC_PRUEBA_TACTIL") == "1" else ("node" if "--test" in command or name.endswith(".mjs") else "desktop")
    flags = ",".join(k for k in ("SDK_BYTES_CHECK", "APKC_ESTILO_CAPTURA", "APKC_LAYOUTPARAMS_FIXTURE", "APKC_PRESENCIA_EXACTA", "APKC_JOURNAL_EXACTO", "APKC_VERIFICAR_MARCO") if os.environ.get(k) == "1") or "none"
    label = f"name={name} profile={profile} flags={flags}"
    start = time.monotonic()
    print(f"STUDIO_BROWSER START {label} start={utc()} limit_s={opt.seconds:g}", flush=True)
    proc = None
    code, status = 125, "supervisor-error"

    def interrupt(sig, _frame):
        raise Interrupted(sig)

    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, interrupt)
    try:
        # PR_SET_CHILD_SUBREAPER (Linux). Unlike process-group-only timeout,
        # this also owns Chromium's detached children after Node is killed.
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.prctl(36, 1, 0, 0, 0) != 0:
            raise OSError(ctypes.get_errno(), "cannot acquire child subreaper")
        proc = subprocess.Popen(command, start_new_session=True)
        result = proc.wait(timeout=opt.seconds)
        code = result if result >= 0 else 128 - result
        status = "pass" if code == 0 else "signal" if result < 0 else "fail"
    except subprocess.TimeoutExpired:
        code, status = 124, "timeout"
    except Interrupted as e:
        code, status = 128 + e.sig, "interrupted"
    except OSError as e:
        print(f"STUDIO_BROWSER ERROR {label}: {e}", file=sys.stderr, flush=True)
    finally:
        # A second cancellation cannot interrupt descendant cleanup. The job
        # controller may still enforce its own outer cancellation deadline.
        for sig in (signal.SIGINT, signal.SIGTERM):
            signal.signal(sig, signal.SIG_IGN)
        try:
            cleaned = cleanup(proc, opt.grace)
        except OSError as e:
            cleaned = False
            print(f"STUDIO_BROWSER ERROR {label}: child cleanup failed: {e}", file=sys.stderr, flush=True)
        if not cleaned:
            print(f"STUDIO_BROWSER ERROR {label}: child cleanup incomplete", file=sys.stderr, flush=True)
            if code == 0:
                code, status = 125, "cleanup-error"
        print(f"STUDIO_BROWSER END {label} end={utc()} duration_s={time.monotonic()-start:.3f} exit={code} status={status}", flush=True)
    return code


if __name__ == "__main__":
    sys.exit(main())
