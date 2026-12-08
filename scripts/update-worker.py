#!/usr/bin/env python3
"""Install one signed immutable worker without changing its panel or shared channels."""

import argparse
from dataclasses import dataclass
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import uuid


IDENTITY = "https://github.com/bwmp-dev/Cove/.github/workflows/images.yml@refs/heads/main"
ISSUER = "https://token.actions.githubusercontent.com"
IMAGE = re.compile(r"ghcr\.io/bwmp-dev/cove-worker@sha256:[a-f0-9]{64}")
HASH = re.compile(r"[a-f0-9]{64}")
REVISION = re.compile(r"[a-f0-9]{40}")


@dataclass(frozen=True)
class Paths:
    binary: Path = Path("/usr/local/bin/cove-worker")
    node_id: Path = Path("/etc/cove/node-id")
    pin: Path = Path("/etc/cove/worker-pin.json")
    guard: Path = Path("/etc/systemd/system/cove-worker-update.service.d/50-operator-pin.conf")
    lock: Path = Path("/run/cove-worker-update.lock")
    backups: Path = Path("/var/backups/cove-worker")
    draining: Path = Path("/var/lib/cove/draining.json")
    trusted_root: Path = Path("/etc/cove/sigstore-trusted-root.json")
    proxy: Path = Path("/var/lib/cove/outbound-proxy.json")


def run(args, **kwargs):
    check = kwargs.pop("check", True)
    result = subprocess.run(args, capture_output=True, text=True, timeout=kwargs.pop("timeout", 120), **kwargs)
    if check and result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} {args[1] if len(args) > 1 else ''} failed")
    return result


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def ensure_directory(path, mode=0o755):
    if path.is_dir():
        return
    ensure_directory(path.parent)
    path.mkdir(mode=mode)
    sync_directory(path)
    sync_directory(path.parent)


def atomic_bytes(path, content, mode):
    ensure_directory(path.parent)
    fd, name = tempfile.mkstemp(prefix=".cove-worker-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(content)
            os.fchmod(file.fileno(), mode)
            file.flush()
            os.fsync(file.fileno())
        os.replace(name, path)
        sync_directory(path.parent)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def atomic_json(path, value):
    atomic_bytes(path, (json.dumps(value, indent=2) + "\n").encode(), 0o600)


def rpc(paths, method):
    result = run([str(paths.binary), "rpc"], input=json.dumps({"method": method}) + "\n", timeout=15)
    return json.loads(result.stdout)


def ready(paths):
    for _ in range(30):
        try:
            if rpc(paths, "probe").get("probe", {}).get("ready") is True:
                return
        except (RuntimeError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError("worker readiness failed")


def resume(paths):
    if rpc(paths, "resume").get("maintenance", {}).get("draining") is not False:
        raise RuntimeError("worker did not resume; keep operations held")


def docker(*args, **kwargs):
    environment = os.environ.copy()
    for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"):
        environment.pop(key, None)
    kwargs["env"] = environment
    return run(["docker", "--host", "unix:///var/run/docker.sock", *args], **kwargs)


def verify_and_extract(args, paths, directory):
    verify = ["cosign", "verify", "--certificate-identity", IDENTITY,
              "--certificate-oidc-issuer", ISSUER]
    if paths.trusted_root.exists():
        verify += ["--trusted-root", str(paths.trusted_root), "--offline"]
    run([*verify, args.image], timeout=180)
    architecture = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine())
    if not architecture:
        raise RuntimeError("unsupported worker architecture")
    docker("pull", "--platform", "linux/" + architecture, args.image)
    labels = json.loads(docker("image", "inspect", "--format", "{{json .Config.Labels}}", args.image).stdout) or {}
    if labels.get("org.opencontainers.image.revision") != args.revision or labels.get("org.opencontainers.image.source") != "https://github.com/bwmp-dev/Cove":
        raise RuntimeError("signed worker image source does not match the expected revision")
    if labels.get("org.opencontainers.image.version") != "beta-" + args.revision:
        raise RuntimeError("signed worker image version does not match the expected revision")
    target = directory / "replacement"
    name = "cove-worker-artifact-" + uuid.uuid4().hex
    owner = uuid.uuid4().hex
    try:
        docker("create", "--name", name, "--network", "none", "--label", "cove.worker-artifact=" + owner, args.image)
        docker("cp", name + ":/usr/local/bin/cove-worker", str(target))
    finally:
        inspected = docker("inspect", "--format", '{{index .Config.Labels "cove.worker-artifact"}}', name, check=False)
        if inspected.returncode == 0:
            if inspected.stdout.strip() != owner:
                raise RuntimeError("artifact extraction cleanup ownership mismatch")
            docker("rm", "-v", name)
    if not target.is_file() or target.is_symlink():
        raise RuntimeError("worker artifact is not a regular executable")
    header = target.read_bytes()[:20]
    machine = {"amd64": 62, "arm64": 183}[architecture]
    if len(header) < 20 or header[:6] != b"\x7fELF\x02\x01" or int.from_bytes(header[18:20], "little") != machine:
        raise RuntimeError("worker artifact is not the expected Linux executable")
    return target


def timer_state():
    loaded = run(["systemctl", "show", "-p", "LoadState", "--value", "cove-worker-update.timer"], check=False).stdout.strip()
    if loaded not in ("loaded", "not-found"):
        raise RuntimeError("cannot inspect the existing worker update timer")
    exists = loaded == "loaded"
    policy = run(["systemctl", "is-enabled", "cove-worker-update.timer"], check=False).stdout.strip() if exists else "disabled"
    if policy not in ("enabled", "disabled"):
        raise RuntimeError("preserve the timer's nonstandard enable/mask policy; explicit recovery is required")
    return {"exists": exists,
            "enabled": policy == "enabled",
            "active": exists and run(["systemctl", "is-active", "--quiet", "cove-worker-update.timer"], check=False).returncode == 0}


def guard_content(paths):
    return f"[Unit]\nConditionPathExists=!{paths.pin}\n".encode()


def finish_committed(pin, paths, directory):
    if not paths.guard.is_file() or paths.guard.is_symlink() or paths.guard.read_bytes() != guard_content(paths):
        raise RuntimeError("committed worker updater guard changed; preserve maintenance")
    ready(paths)
    resume(paths)
    pin["phase"] = "complete"
    atomic_json(paths.pin, pin)
    atomic_json(directory / "receipt.json", pin)
    return pin


def update(args, paths):
    if not IMAGE.fullmatch(args.image) or not REVISION.fullmatch(args.revision) or not HASH.fullmatch(args.expected_current):
        raise RuntimeError("provide an immutable official worker digest, full source revision and installed binary checksum")
    current = sha(paths.binary)
    if paths.pin.is_symlink():
        raise RuntimeError("worker pin must be a regular protected file")
    if paths.pin.exists():
        pin = json.loads(paths.pin.read_text())
        matches = pin.get("node_id") == args.node_id and pin.get("image") == args.image and pin.get("revision") == args.revision and pin.get("installed_sha256") == current
        if matches and pin.get("phase") == "complete":
            if not paths.guard.is_file() or paths.guard.is_symlink() or paths.guard.read_bytes() != guard_content(paths):
                raise RuntimeError("completed worker updater guard changed; preserve maintenance")
            ready(paths)
            return pin
        if matches and pin.get("phase") == "installed":
            backup = Path(pin["backup"])
            if not backup.resolve().is_relative_to(paths.backups.resolve()) or not backup.is_file() or sha(backup) != pin["previous_sha256"]:
                raise RuntimeError("committed worker recovery copy is unavailable")
            return finish_committed(pin, paths, backup.parent)
        raise RuntimeError("an existing worker pin needs explicit recovery or follow-panel confirmation")
    if current != args.expected_current or paths.binary.is_symlink():
        raise RuntimeError("installed worker differs from the approved baseline")
    if paths.draining.exists():
        raise RuntimeError("worker is already in maintenance; preserve the existing hold")
    run(["systemctl", "is-active", "--quiet", "cove-worker"])
    if paths.guard.exists() or paths.guard.is_symlink():
        raise RuntimeError("operator pin guard already exists; do not replace existing settings")
    before_timer = timer_state()
    ensure_directory(paths.backups, 0o700)
    directory = Path(tempfile.mkdtemp(prefix="update-", dir=paths.backups))
    os.chmod(directory, 0o700)
    sync_directory(directory)
    sync_directory(paths.backups)
    replacement = verify_and_extract(args, paths, directory)
    backup = directory / "previous"
    atomic_bytes(backup, paths.binary.read_bytes(), 0o700)
    if sha(backup) != current:
        raise RuntimeError("worker recovery copy checksum mismatch")
    pin = {"version": 1, "node_id": args.node_id, "image": args.image, "revision": args.revision,
           "previous_sha256": current, "installed_sha256": sha(replacement), "backup": str(backup),
           "timer_before": before_timer, "phase": "verified",
           "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    drained = False
    drain_requested = False
    replaced = False
    committed = False
    try:
        atomic_bytes(paths.guard, guard_content(paths), 0o644)
        run(["systemctl", "daemon-reload"])
        atomic_json(paths.pin, pin)
        if pin["timer_before"]["exists"]:
            run(["systemctl", "disable", "--now", "cove-worker-update.timer"])
        deadline = time.monotonic() + 30 * 60
        while True:
            drain_requested = True
            state = rpc(paths, "drain").get("maintenance", {})
            drained = state.get("draining") is True
            active = state.get("active")
            if not drained or type(active) is not int or active < 0:
                raise RuntimeError("worker returned an invalid drain receipt")
            if active == 0:
                break
            if time.monotonic() >= deadline:
                raise RuntimeError("worker remained busy; replacement deferred")
            time.sleep(5)
        pin["phase"] = "drained"
        atomic_json(paths.pin, pin)
        # An interrupted stop can already have changed the service state.
        replaced = True
        run(["systemctl", "stop", "cove-worker"])
        atomic_bytes(paths.binary, replacement.read_bytes(), 0o755)
        if sha(paths.binary) != pin["installed_sha256"]:
            raise RuntimeError("installed worker checksum mismatch")
        run(["systemctl", "start", "cove-worker"])
        ready(paths)
        pin["phase"] = "installed"
        atomic_json(paths.pin, pin)
        atomic_json(directory / "receipt.json", pin)
        committed = True
        return finish_committed(pin, paths, directory)
    except BaseException:
        if committed:
            raise RuntimeError("worker replacement is committed; verify the pin and maintenance before further operations") from None
        recovered = not replaced
        if replaced:
            try:
                run(["systemctl", "stop", "cove-worker"])
                atomic_bytes(paths.binary, backup.read_bytes(), 0o755)
                run(["systemctl", "start", "cove-worker"])
                ready(paths)
                recovered = True
            except Exception:
                pin["phase"] = "rollback-failed"
        if drained and recovered:
            try:
                resume(paths)
            except Exception:
                recovered = False
        if drain_requested and not drained:
            recovered = False
            pin["maintenance_uncertain"] = True
        if pin["phase"] != "rollback-failed":
            pin["phase"] = "rolled-back" if recovered else "recovery-held"
        pin["current_sha256"] = sha(paths.binary)
        atomic_json(paths.pin, pin)
        atomic_json(directory / "receipt.json", pin)
        raise


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def follow_panel(args, paths):
    origin = urllib.parse.urlsplit(args.panel_origin)
    if origin.scheme != "https" or not origin.hostname or origin.username or origin.password or origin.path not in ("", "/") or origin.query or origin.fragment:
        raise RuntimeError("provide the existing HTTPS panel origin")
    if not paths.pin.exists():
        raise RuntimeError("no operator worker pin exists")
    pin = json.loads(paths.pin.read_text())
    before = pin.get("timer_before", {})
    if any(type(before.get(key)) is not bool for key in ("exists", "enabled", "active")):
        raise RuntimeError("saved worker timer policy is unavailable; preserve the pin")
    current = sha(paths.binary)
    if current != args.expected_current or pin.get("node_id") != args.node_id:
        raise RuntimeError("worker baseline or node identity changed")
    architecture = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine())
    if not architecture:
        raise RuntimeError("unsupported worker architecture")
    url = args.panel_origin.rstrip("/") + "/releases/worker/" + architecture
    with urllib.request.build_opener(NoRedirect()).open(url, timeout=15) as response:
        data = response.read(4097)
    if len(data) > 4096 or json.loads(data).get("sha256") != current:
        raise RuntimeError("panel still serves a different worker; keep the node pinned")
    ready(paths)
    if paths.draining.exists() or not paths.guard.is_file() or paths.guard.read_bytes() != guard_content(paths):
        raise RuntimeError("maintenance or updater guard changed; preserve the hold")
    try:
        paths.guard.unlink()
        sync_directory(paths.guard.parent)
        run(["systemctl", "daemon-reload"])
        if before["enabled"]:
            run(["systemctl", "enable", "cove-worker-update.timer"])
        if before["active"]:
            run(["systemctl", "start", "cove-worker-update.timer"])
        paths.pin.unlink()
        sync_directory(paths.pin.parent)
    except BaseException:
        failures = []
        actions = []
        if before["exists"]:
            actions.append(("timer", lambda: run(["systemctl", "disable", "--now", "cove-worker-update.timer"])))
        actions.extend([
            ("pin", lambda: atomic_json(paths.pin, pin)),
            ("guard", lambda: atomic_bytes(paths.guard, guard_content(paths), 0o644)),
            ("reload", lambda: run(["systemctl", "daemon-reload"])),
        ])
        for stage, action in actions:
            try:
                action()
            except Exception:
                failures.append(stage)
        if failures:
            raise RuntimeError("follow-panel recovery needs operator inspection: " + ", ".join(failures)) from None
        raise
    return {"node_id": args.node_id, "following_panel": True, "sha256": current}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node-id", required=True)
    parser.add_argument("--expected-current", required=True, help="SHA256 of the approved installed worker")
    parser.add_argument("--image", default="")
    parser.add_argument("--revision", default="")
    parser.add_argument("--follow-panel", action="store_true")
    parser.add_argument("--panel-origin", default="")
    args = parser.parse_args()
    if args.follow_panel and (args.image or args.revision) or not args.follow_panel and args.panel_origin:
        parser.error("choose either a pinned worker image or explicit follow-panel recovery")
    paths = Paths()
    if os.geteuid() != 0 or paths.node_id.read_text().strip() != args.node_id or not HASH.fullmatch(args.expected_current):
        parser.error("run as root on the explicitly selected enrolled node with its approved worker checksum")
    if paths.proxy.exists():
        proxy = json.loads(paths.proxy.read_text())
        for name in ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"):
            value = proxy.get(name.lower(), "")
            if not isinstance(value, str) or "\x00" in value:
                raise RuntimeError("invalid protected outbound proxy configuration")
            os.environ[name] = os.environ[name.lower()] = value
    def interrupted(_number, _frame):
        raise InterruptedError("worker maintenance interrupted")
    for name in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(name, interrupted)
    with paths.lock.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        receipt = follow_panel(args, paths) if args.follow_panel else update(args, paths)
    print(json.dumps(receipt))


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("Worker maintenance failed; inspect the protected pin and retained recovery receipt.", file=sys.stderr)
        sys.exit(1)
