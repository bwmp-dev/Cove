import argparse
import hashlib
import importlib.util
import io
import json
import os
import stat
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(os.name == "posix", "Requires Linux updater APIs")
class WorkerPinTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("cove_worker_pin", Path(__file__).with_name("update-worker.py"))
        self.module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = self.module
        spec.loader.exec_module(self.module)
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        root = Path(self.scratch.name)
        names = {"binary": "bin/cove-worker", "node_id": "etc/node-id", "pin": "etc/pin.json",
                 "guard": "units/update.d/pin.conf", "lock": "run/lock", "backups": "backups",
                 "draining": "state/draining.json", "trusted_root": "etc/trusted.json", "proxy": "state/proxy.json"}
        self.paths = self.module.Paths(**{key: root / name for key, name in names.items()})
        for path in names.values():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
        self.old = b"ordinary previous worker"
        self.new = b"\x7fELF\x02\x01" + b"\0" * 12 + (62).to_bytes(2, "little") + b"ordinary replacement worker"
        self.paths.binary.write_bytes(self.old)
        self.paths.node_id.write_text("fixture-node")
        self.args = argparse.Namespace(image="ghcr.io/bwmp-dev/cove-worker@sha256:" + "b" * 64,
                                       revision="a" * 40, expected_current=hashlib.sha256(self.old).hexdigest(),
                                       node_id="fixture-node", panel_origin="https://panel.example.com")
        self.calls = []
        self.rpc_methods = []
        self.fail_signature = self.fail_readiness = self.fail_copy = self.fail_timer_start = False
        self.fail_all_readiness = False
        self.fail_resume_reply = self.fail_drain_reply = False
        self.timer_policy = None
        self.wrong_revision = self.wrong_owner = False
        self.timer_enabled = self.timer_active = True
        self.drains = 0
        self.active_before_empty = 0
        self.owner = ""
        self.container_present = False
        self.module.run = self.command
        self.module.time.sleep = lambda _: None
        self.module.platform.machine = lambda: "x86_64"

    def command(self, args, **kwargs):
        self.calls.append(args)
        output, code = "", 0
        if args[0] == "cosign":
            self.assertEqual(args[1], "verify")
            self.assertIn(self.module.IDENTITY, args)
            self.assertIn(self.module.ISSUER, args)
            if self.fail_signature:
                raise RuntimeError("signature verification failed")
        elif args[0] == "docker":
            self.assertEqual(args[1:3], ["--host", "unix:///var/run/docker.sock"])
            command = args[3:]
            if command[0] == "pull":
                self.assertEqual(command[-1], self.args.image)
            elif command[:2] == ["image", "inspect"]:
                output = json.dumps({"org.opencontainers.image.source": "https://github.com/bwmp-dev/Cove",
                                     "org.opencontainers.image.version": "beta-" + self.args.revision,
                                     "org.opencontainers.image.revision": "c" * 40 if self.wrong_revision else self.args.revision})
            elif command[0] == "create":
                self.assertIn("none", command)
                self.owner = command[command.index("--label") + 1].split("=", 1)[1]
                self.container_present = True
                output = "fixture-extraction-container"
            elif command[0] == "cp":
                if self.fail_copy:
                    raise RuntimeError("fixture extraction failed")
                Path(command[-1]).write_bytes(self.new)
            elif command[0] == "inspect":
                output = "different-owner" if self.wrong_owner else self.owner
            elif command[0] == "rm":
                self.assertTrue(self.container_present)
                self.assertEqual(command[1], "-v")
                self.container_present = False
            else:
                self.fail("unexpected Docker action: " + str(command))
        elif args[0] == "systemctl":
            self.assertTrue(all(name in ["cove-worker", "cove-worker-update.timer"] for name in args if name.startswith("cove-")))
            if args[1] == "show":
                output = "loaded"
            elif args[1] == "is-enabled":
                output = self.timer_policy or ("enabled" if self.timer_enabled else "disabled")
                code = 0 if self.timer_enabled else 1
            elif args[1] == "is-active":
                code = 0 if args[-1] == "cove-worker" or self.timer_active else 3
            elif args[1] == "disable":
                self.timer_enabled = self.timer_active = False
            elif args[1] == "enable":
                self.timer_enabled = True
            elif args[1] == "start" and args[-1] == "cove-worker-update.timer":
                if self.fail_timer_start:
                    raise RuntimeError("timer restoration failed")
                self.timer_active = True
        elif args == [str(self.paths.binary), "rpc"]:
            method = json.loads(kwargs["input"])["method"]
            self.rpc_methods.append(method)
            if method == "drain":
                self.paths.draining.touch()
                self.drains += 1
                if self.fail_drain_reply:
                    self.fail_drain_reply = False
                    raise RuntimeError("drain reply unavailable")
                output = json.dumps({"maintenance": {"draining": True, "active": int(self.drains <= self.active_before_empty)}})
            elif method == "resume":
                self.paths.draining.unlink(missing_ok=True)
                if self.fail_resume_reply:
                    self.fail_resume_reply = False
                    raise RuntimeError("resume reply unavailable")
                output = json.dumps({"maintenance": {"draining": False}})
            elif method == "probe":
                output = json.dumps({"probe": {"ready": not self.fail_all_readiness and not (self.fail_readiness and self.paths.binary.read_bytes() == self.new)}})
            else:
                self.fail("unexpected RPC")
        else:
            self.fail("unexpected command " + str(args))
        if code and kwargs.get("check", True):
            raise RuntimeError("fixture command failed")
        return subprocess.CompletedProcess(args, code, output, "")

    def update(self):
        return self.module.update(self.args, self.paths)

    def test_signed_worker_replaces_only_selected_worker_and_holds_old_updater(self):
        self.active_before_empty = 2
        receipt = self.update()
        self.assertEqual(receipt["phase"], "complete")
        self.assertEqual(self.paths.binary.read_bytes(), self.new)
        self.assertEqual(Path(receipt["backup"]).read_bytes(), self.old)
        self.assertEqual(receipt["installed_sha256"], hashlib.sha256(self.new).hexdigest())
        self.assertFalse(self.paths.draining.exists())
        self.assertFalse(self.timer_enabled or self.timer_active)
        self.assertEqual(self.paths.guard.read_bytes(), self.module.guard_content(self.paths))
        self.assertFalse(self.container_present)
        self.assertEqual(self.drains, 3)
        self.assertFalse(any("restart" in call for call in self.calls))

    def test_unverified_signature_changes_neither_worker_timer_nor_maintenance(self):
        self.fail_signature = True
        with self.assertRaisesRegex(RuntimeError, "signature"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertFalse(self.paths.pin.exists() or self.paths.guard.exists() or self.paths.draining.exists())
        self.assertTrue(self.timer_enabled and self.timer_active)
        self.assertFalse(any(call[0] == "docker" for call in self.calls))

    def test_wrong_signed_source_changes_no_service(self):
        self.wrong_revision = True
        with self.assertRaisesRegex(RuntimeError, "source"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertFalse(any(call[0] == "systemctl" and call[1] in ["stop", "start", "disable"] for call in self.calls))

    def test_changed_installed_baseline_is_refused_before_download(self):
        self.args.expected_current = "d" * 64
        with self.assertRaisesRegex(RuntimeError, "baseline"):
            self.update()
        self.assertEqual(self.calls, [])

    def test_preserves_existing_operator_maintenance(self):
        self.paths.draining.touch()
        with self.assertRaisesRegex(RuntimeError, "maintenance"):
            self.update()
        self.assertTrue(self.paths.draining.exists())
        self.assertEqual(self.calls, [])

    def test_failed_readiness_restores_exact_worker_and_keeps_old_panel_fenced(self):
        self.fail_readiness = True
        with self.assertRaisesRegex(RuntimeError, "readiness"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertFalse(self.paths.draining.exists())
        self.assertEqual(json.loads(self.paths.pin.read_text())["phase"], "rolled-back")
        self.assertFalse(self.timer_enabled or self.timer_active)
        self.assertTrue(self.paths.guard.exists())

    def test_partial_extraction_removes_only_its_stopped_container(self):
        self.fail_copy = True
        with self.assertRaisesRegex(RuntimeError, "extraction"):
            self.update()
        self.assertFalse(self.container_present)
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertFalse(self.paths.pin.exists())

    def test_wrong_executable_architecture_is_refused_before_maintenance(self):
        self.new = self.new[:18] + (183).to_bytes(2, "little") + self.new[20:]
        with self.assertRaisesRegex(RuntimeError, "Linux executable"):
            self.update()
        self.assertFalse(self.container_present or self.paths.pin.exists() or self.paths.draining.exists())
        self.assertEqual(self.paths.binary.read_bytes(), self.old)

    def test_failed_rollback_keeps_maintenance_and_updater_hold(self):
        self.fail_all_readiness = True
        with self.assertRaisesRegex(RuntimeError, "readiness"):
            self.update()
        self.assertTrue(self.paths.draining.exists() and self.paths.guard.exists())
        self.assertEqual(json.loads(self.paths.pin.read_text())["phase"], "rollback-failed")
        self.assertFalse(self.timer_enabled or self.timer_active)

    def test_cleanup_refuses_a_different_container_owner(self):
        self.wrong_owner = True
        with self.assertRaisesRegex(RuntimeError, "ownership"):
            self.update()
        self.assertTrue(self.container_present)
        self.assertFalse(any(call[:4] == ["docker", "--host", "unix:///var/run/docker.sock", "rm"] for call in self.calls))

    def test_repeat_completed_pin_does_not_replace_worker_again(self):
        receipt = self.update()
        self.calls.clear()
        self.assertEqual(self.update(), receipt)
        self.assertFalse(any(call[0] in ["docker", "systemctl", "cosign"] for call in self.calls))

    def panel_reply(self, checksum):
        class Opener:
            def open(_, url, timeout):
                self.assertEqual(url, "https://panel.example.com/releases/worker/amd64")
                return io.BytesIO(json.dumps({"sha256": checksum}).encode())
        self.module.urllib.request.build_opener = lambda *_: Opener()

    def test_follow_panel_refuses_an_older_bundle_without_mutation(self):
        self.update()
        self.args.expected_current = self.module.sha(self.paths.binary)
        self.panel_reply(hashlib.sha256(self.old).hexdigest())
        self.calls.clear()
        with self.assertRaisesRegex(RuntimeError, "different worker"):
            self.module.follow_panel(self.args, self.paths)
        self.assertTrue(self.paths.pin.exists() and self.paths.guard.exists())
        self.assertEqual(self.calls, [])

    def test_follow_matching_panel_restores_original_timer_only(self):
        self.update()
        self.args.expected_current = self.module.sha(self.paths.binary)
        self.panel_reply(self.args.expected_current)
        receipt = self.module.follow_panel(self.args, self.paths)
        self.assertTrue(receipt["following_panel"])
        self.assertTrue(self.timer_enabled and self.timer_active)
        self.assertFalse(self.paths.pin.exists() or self.paths.guard.exists())
        self.assertEqual(self.paths.binary.read_bytes(), self.new)

    def test_timer_restore_failure_keeps_a_recoverable_pin_and_guard(self):
        self.update()
        self.args.expected_current = self.module.sha(self.paths.binary)
        self.panel_reply(self.args.expected_current)
        self.fail_timer_start = True
        with self.assertRaisesRegex(RuntimeError, "timer"):
            self.module.follow_panel(self.args, self.paths)
        self.assertTrue(self.paths.pin.exists() and self.paths.guard.exists())
        self.assertFalse(self.timer_enabled or self.timer_active)

    def test_follow_panel_preserves_a_previously_disabled_timer(self):
        self.timer_enabled = self.timer_active = False
        self.update()
        self.args.expected_current = self.module.sha(self.paths.binary)
        self.panel_reply(self.args.expected_current)
        self.module.follow_panel(self.args, self.paths)
        self.assertFalse(self.timer_enabled or self.timer_active)

    def test_final_pin_write_failure_never_stops_a_resumed_worker(self):
        original = self.module.atomic_json
        failed = False
        def write(path, value):
            nonlocal failed
            if path == self.paths.pin and value.get("phase") == "complete" and not failed:
                failed = True
                raise OSError("fixture final write failure")
            return original(path, value)
        self.module.atomic_json = write
        with self.assertRaisesRegex(RuntimeError, "committed"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.new)
        self.assertEqual(sum(call == ["systemctl", "stop", "cove-worker"] for call in self.calls), 1)
        self.assertFalse(self.paths.draining.exists())
        self.assertEqual(json.loads(self.paths.pin.read_text())["phase"], "installed")
        self.calls.clear()
        self.assertEqual(self.update()["phase"], "complete")
        self.assertFalse(any(call[0] == "systemctl" for call in self.calls))

    def test_resume_reply_loss_keeps_committed_worker_and_can_finish_idempotently(self):
        self.fail_resume_reply = True
        with self.assertRaisesRegex(RuntimeError, "committed"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.new)
        self.assertFalse(self.paths.draining.exists())
        self.assertEqual(sum(call == ["systemctl", "stop", "cove-worker"] for call in self.calls), 1)
        self.assertEqual(self.update()["phase"], "complete")

    def test_drain_reply_loss_preserves_uncertain_hold_without_stopping_worker(self):
        self.fail_drain_reply = True
        with self.assertRaisesRegex(RuntimeError, "drain reply"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertTrue(self.paths.draining.exists())
        pin = json.loads(self.paths.pin.read_text())
        self.assertEqual(pin["phase"], "recovery-held")
        self.assertTrue(pin["maintenance_uncertain"])
        self.assertFalse(any(call == ["systemctl", "stop", "cove-worker"] for call in self.calls))

    def test_failed_commit_receipt_before_resume_rolls_back_while_drained(self):
        original = self.module.atomic_json
        failed = False
        def write(path, value):
            nonlocal failed
            if path.name == "receipt.json" and value.get("phase") == "installed" and not failed:
                failed = True
                raise OSError("fixture commit write failure")
            return original(path, value)
        self.module.atomic_json = write
        with self.assertRaisesRegex(OSError, "commit write"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertFalse(self.paths.draining.exists())
        self.assertEqual(json.loads(self.paths.pin.read_text())["phase"], "rolled-back")

    def test_failed_backup_sync_prevents_any_worker_stop_or_pin(self):
        original = self.module.os.fsync
        def fsync(fd):
            if stat.S_ISREG(os.fstat(fd).st_mode):
                raise OSError("fixture backup sync failure")
            return original(fd)
        self.module.os.fsync = fsync
        self.addCleanup(setattr, self.module.os, "fsync", original)
        with self.assertRaisesRegex(OSError, "backup sync"):
            self.update()
        self.assertEqual(self.paths.binary.read_bytes(), self.old)
        self.assertFalse(self.paths.pin.exists() or self.paths.draining.exists())
        self.assertFalse(any(call == ["systemctl", "stop", "cove-worker"] for call in self.calls))

    def test_nonstandard_timer_policy_is_preserved_without_download_or_pin(self):
        self.timer_policy = "enabled-runtime"
        with self.assertRaisesRegex(RuntimeError, "nonstandard"):
            self.update()
        self.assertFalse(self.paths.pin.exists() or self.paths.draining.exists())
        self.assertFalse(any(call[0] in ["docker", "cosign"] for call in self.calls))

    def test_repeat_completed_operation_preserves_later_operator_maintenance(self):
        self.update()
        self.paths.draining.touch()
        self.rpc_methods.clear()
        self.assertEqual(self.update()["phase"], "complete")
        self.assertTrue(self.paths.draining.exists())
        self.assertEqual(self.rpc_methods, ["probe"])

    def test_post_unlink_sync_failure_restores_pin_guard_and_timer_hold(self):
        self.update()
        self.args.expected_current = self.module.sha(self.paths.binary)
        self.panel_reply(self.args.expected_current)
        original = self.module.sync_directory
        failed = False
        def sync(path):
            nonlocal failed
            if path == self.paths.pin.parent and not self.paths.pin.exists() and not failed:
                failed = True
                raise OSError("fixture post-unlink sync failure")
            return original(path)
        self.module.sync_directory = sync
        with self.assertRaisesRegex(OSError, "post-unlink"):
            self.module.follow_panel(self.args, self.paths)
        self.assertTrue(self.paths.pin.exists() and self.paths.guard.exists())
        self.assertFalse(self.timer_enabled or self.timer_active)
        self.assertEqual(self.module.follow_panel(self.args, self.paths)["following_panel"], True)


if __name__ == "__main__":
    unittest.main()
