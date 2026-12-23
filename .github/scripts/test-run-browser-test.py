#!/usr/bin/env python3
"""CI watchdog test with inert fake Node and a detached child; no browser/network."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

WRAPPER = Path(__file__).with_name("run-browser-test.py")
FAKE = '''#!/usr/bin/env python3
import json, os, signal, subprocess, sys, time
mode=sys.argv[2]
if mode=="pass":
    print(json.dumps({"argv":sys.argv[1:],"env":os.environ.get("FIXTURE_ENV")}))
    sys.exit(0)
if mode=="fail":sys.exit(7)
if mode=="exit124":sys.exit(124)
if mode=="signal":os.kill(os.getpid(),signal.SIGKILL)
if mode in ("timeout","orphan"):
    # Job-owned nested process deliberately detaches and ignores TERM.
    # Write its actual PID only after the handler was installed.
    code="import os,signal,sys,time; signal.signal(signal.SIGTERM,signal.SIG_IGN); open(sys.argv[1],'w').write(str(os.getpid())); time.sleep(90)"
    subprocess.Popen([sys.executable,"-c",code,sys.argv[3]],start_new_session=True)
    if mode=="orphan":
        while not os.path.exists(sys.argv[3]):time.sleep(0.01)
        sys.exit(0)
    time.sleep(90)
'''

with tempfile.TemporaryDirectory(prefix="studio-watchdog-") as tmp:
    fake = Path(tmp, "node")
    fake.write_text(FAKE, encoding="utf-8")
    fake.chmod(0o700)
    env = {**os.environ, "PATH": tmp + os.pathsep + os.environ["PATH"], "FIXTURE_ENV": "unchanged value", "APKC_PRUEBA_TACTIL": "1", "APKC_LAYOUTPARAMS_FIXTURE": "1"}

    def run(mode, *args, seconds=20):
        result = subprocess.run([sys.executable, str(WRAPPER), "--seconds", str(seconds), "--grace", "0.3", "node", "fixture.cjs", mode, *args],
                                env=env, capture_output=True, text=True, timeout=35)
        print(result.stdout, end="")
        print(result.stderr, end="", file=sys.stderr)
        assert "STUDIO_BROWSER START name=fixture.cjs profile=touch" in result.stdout
        assert "APKC_LAYOUTPARAMS_FIXTURE" in result.stdout
        assert "STUDIO_BROWSER END name=fixture.cjs profile=touch" in result.stdout
        assert "duration_s=" in result.stdout and "start=" in result.stdout and "end=" in result.stdout
        return result

    success = run("pass", "path with spaces", "--verbatim")
    assert success.returncode == 0 and "exit=0 status=pass" in success.stdout
    line = next(x for x in success.stdout.splitlines() if x.startswith("{"))
    assert json.loads(line) == {"argv": ["fixture.cjs", "pass", "path with spaces", "--verbatim"], "env": "unchanged value"}
    fail = run("fail")
    assert fail.returncode == 7 and "exit=7 status=fail" in fail.stdout
    normal124 = run("exit124")
    assert normal124.returncode == 124 and "exit=124 status=fail" in normal124.stdout
    killed = run("signal")
    assert killed.returncode == 137 and "exit=137 status=signal" in killed.stdout
    pidfile = Path(tmp, "detached.pid")
    timed = run("timeout", str(pidfile), seconds=5)
    assert timed.returncode == 124 and "exit=124 status=timeout" in timed.stdout
    def assert_reaped(path):
        child = int(path.read_text())
        try:
            os.kill(child, 0)
        except ProcessLookupError:
            pass
        else:
            raise AssertionError("detached child survived/reaping failed")
    assert_reaped(pidfile)
    orphan = Path(tmp, "orphan.pid")
    success_orphan = run("orphan", str(orphan))
    assert success_orphan.returncode == 0 and "exit=0 status=pass" in success_orphan.stdout
    assert_reaped(orphan)
print("PASS: argv/env preserved; pass/fail/signal/timeout distinguished; detached children terminated and reaped after timeout and normal exit")
