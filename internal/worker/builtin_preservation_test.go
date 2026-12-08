package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestBuiltinLocalComposePreservesPinnedDatabaseAndInactiveHooks(t *testing.T) {
	if _, err := exec.LookPath("docker"); err != nil {
		t.Skip("Docker Compose executable required; no daemon needed")
	}
	if err := exec.Command("docker", "compose", "version").Run(); err != nil {
		t.Skip("Docker Compose plugin required; no daemon needed")
	}
	engine := &Engine{Root: t.TempDir(), Run: RunCommand}
	workload := "builtin-preservation"
	directory := filepath.Join(engine.Root, "workloads", workload)
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	previous := filepath.Join(directory, "previous.json")
	database := map[string]any{
		"image": "sha256:" + strings.Repeat("d", 64), "pull_policy": "never",
		"read_only": true, "user": "999:999", "cap_drop": []string{"ALL"},
		"environment": map[string]any{"PGDATA": "/data", "ORDINARY_LITERAL": "dollar-$fixture"},
		"command":     []string{"postgres", "-D", "/data"},
		"volumes":     []any{map[string]any{"type": "volume", "source": "data", "target": "/data"}},
		"networks":    map[string]any{"database": map[string]any{}},
	}
	base := map[string]any{
		"services": map[string]any{
			"app":      map[string]any{"image": "sha256:" + strings.Repeat("a", 64)},
			"database": database,
		},
		"volumes":  map[string]any{"data": map[string]any{"external": true, "name": "ordinary-fixture-data"}},
		"networks": map[string]any{"database": map[string]any{"internal": true}},
	}
	if err := writeJSON(previous, literalCompose(base)); err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(filepath.Join(directory, "current.json"), deployedState{ComposePath: previous}); err != nil {
		t.Fatal(err)
	}
	readCompose := func(path string, allProfiles bool) map[string]any {
		t.Helper()
		args := []string{"docker", "compose", "--project-name", engine.composeProject(workload), "--file", path}
		if allProfiles {
			args = append(args, "--profile", "*")
		}
		var output bytes.Buffer
		if err := RunCommand(context.Background(), directory, append(args, "config", "--format", "json"), nil, &output); err != nil {
			t.Fatal(err, output.String())
		}
		var result map[string]any
		if err := json.Unmarshal(output.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	serviceHash := func(path string) string {
		t.Helper()
		var output bytes.Buffer
		args := []string{"docker", "compose", "--project-name", engine.composeProject(workload), "--file", path, "config", "--hash", "database"}
		if err := RunCommand(context.Background(), directory, args, nil, &output); err != nil {
			t.Fatal(err, output.String())
		}
		return strings.TrimSpace(output.String())
	}
	expected := readCompose(previous, false)["services"].(map[string]any)["database"]
	expectedHash := serviceHash(previous)
	next := readCompose(previous, false)
	services := next["services"].(map[string]any)
	services["app"].(map[string]any)["image"] = "sha256:" + strings.Repeat("b", 64)
	services["package-check"] = map[string]any{
		"image": "sha256:" + strings.Repeat("b", 64), "profiles": []string{"checks"}, "network_mode": "none",
		"command": []string{"true"},
	}
	requested := filepath.Join(directory, "requested.json")
	// readCompose returns CLI-escaped literal dollars, like a retained snapshot.
	if err := writeJSON(requested, next); err != nil {
		t.Fatal(err)
	}
	for _, release := range []string{"first", "second"} {
		defaults := map[string]string{
			CoveRelease: release, CoveProject: "ordinary-fixture", CoveEnvironment: "preview",
			CoveFQDN: "fixture.invalid", CoveURL: "https://fixture.invalid", CoveCommitSHA: "", CoveBranch: "",
		}
		environment, _ := mergeBuiltinDefaults(nil, defaults)
		request := Request{ID: release, Workload: workload, Environment: environment, BuiltinDefaults: defaults}
		env := []string{}
		for key, value := range environment {
			env = append(env, key+"="+value)
		}
		args := []string{"docker", "compose", "--project-name", engine.composeProject(workload), "--file", requested}
		path, err := engine.prepareBuiltinEnvironment(context.Background(), request, directory, args, env)
		if err != nil {
			t.Fatal(err)
		}
		generated := readCompose(path, true)["services"].(map[string]any)
		if !reflect.DeepEqual(generated["database"], expected) || serviceHash(path) != expectedHash {
			t.Error("builtin preparation changed the unrelated pinned database or its actual Compose hash")
		}
		if _, exists := generated["package-check"]; !exists {
			t.Error("required inactive pre-deployment helper was dropped")
		}
		if _, active := readCompose(path, false)["services"].(map[string]any)["package-check"]; active {
			t.Fatal("preserving the helper activated its profile")
		}
		app := generated["app"].(map[string]any)
		if app["environment"].(map[string]any)[CoveRelease] != release {
			t.Fatal("changed app did not receive current release metadata")
		}
	}
}

func TestBuiltinPreservationRefreshesChangedAndMutableServices(t *testing.T) {
	for _, kind := range []string{"pinned-unchanged", "pinned-repository-unchanged", "changed-image", "changed-environment", "mutable-image", "build", "legacy-override"} {
		t.Run(kind, func(t *testing.T) {
			engine := &Engine{Root: t.TempDir()}
			directory := filepath.Join(engine.Root, "workloads", "fixture")
			if err := os.MkdirAll(directory, 0700); err != nil {
				t.Fatal(err)
			}
			previousPath := filepath.Join(directory, "previous.json")
			if err := writeJSON(filepath.Join(directory, "current.json"), deployedState{ComposePath: previousPath}); err != nil {
				t.Fatal(err)
			}
			before := map[string]any{"image": "sha256:" + strings.Repeat("a", 64), "environment": map[string]string{"FIXTURE": "ordinary"}}
			if kind == "mutable-image" {
				before["image"] = "ordinary-fixture:latest"
			}
			if kind == "pinned-repository-unchanged" {
				before["image"] = "example.invalid/fixture@sha256:" + strings.Repeat("a", 64)
			}
			if kind == "build" {
				before["build"] = map[string]any{"context": "."}
			}
			previous, _ := json.Marshal(map[string]any{"services": map[string]any{"app": before}})
			if kind == "changed-image" {
				before["image"] = "sha256:" + strings.Repeat("b", 64)
			}
			if kind == "changed-environment" {
				before["environment"] = map[string]string{"FIXTURE": "changed"}
			}
			next, _ := json.Marshal(map[string]any{"services": map[string]any{"app": before}})
			engine.Run = func(_ context.Context, _ string, args, _ []string, output io.Writer) error {
				if !strings.Contains(strings.Join(args, " "), "--profile * config --format json") {
					t.Fatal("resolution must include every profile without activating deployment profiles")
				}
				data := next
				if args[5] == previousPath {
					data = previous
				}
				_, err := output.Write(data)
				return err
			}
			request := Request{ID: "next", Workload: "fixture", BuiltinDefaults: map[string]string{CoveRelease: "next"}, Environment: map[string]string{CoveRelease: "next"}}
			if kind == "legacy-override" {
				request.BuiltinDefaults[CoveURL] = "default"
				request.Environment[CoveURL] = "explicit"
			}
			path, err := engine.prepareBuiltinEnvironment(context.Background(), request, directory, []string{"docker", "compose", "--file", "next.json"}, nil)
			if err != nil {
				t.Fatal(err)
			}
			data, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var result struct {
				Services map[string]struct {
					Environment map[string]string `json:"environment"`
					Build       map[string]any    `json:"build"`
				} `json:"services"`
			}
			if err := json.Unmarshal(data, &result); err != nil {
				t.Fatal(err)
			}
			got := result.Services["app"].Environment[CoveRelease]
			unchanged := strings.HasSuffix(kind, "unchanged")
			if unchanged && got != "" || !unchanged && got != "next" {
				t.Fatalf("release metadata: got %q; unchanged=%v", got, unchanged)
			}
		})
	}
}

func TestBuiltinRetainedInspectionFailsClosedWithoutPrivateOutput(t *testing.T) {
	engine := &Engine{Root: t.TempDir()}
	directory := filepath.Join(engine.Root, "workloads", "fixture")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(filepath.Join(directory, "current.json"), deployedState{ComposePath: "private-prior.json"}); err != nil {
		t.Fatal(err)
	}
	engine.Run = func(_ context.Context, _ string, args, _ []string, output io.Writer) error {
		if strings.Contains(strings.Join(args, " "), "private-prior.json") {
			io.WriteString(output, "private-fixture-value")
			return errors.New("private-fixture-provider-error")
		}
		_, err := io.WriteString(output, `{"services":{"app":{"image":"ordinary:latest"}}}`)
		return err
	}
	request := Request{ID: "next", Workload: "fixture", BuiltinDefaults: map[string]string{CoveRelease: "next"}}
	path, err := engine.prepareBuiltinEnvironment(context.Background(), request, directory, []string{"docker", "compose"}, nil)
	if err == nil || path != "" || strings.Contains(err.Error(), "private-fixture") {
		t.Fatal("retained comparison did not fail closed with a bounded error", path, err)
	}
}

func TestBuiltinLocalComposeSequentialReleaseAndRollback(t *testing.T) {
	if err := exec.Command("docker", "compose", "version").Run(); err != nil {
		t.Skip("Docker Compose plugin required; no daemon needed")
	}
	for _, repository := range []bool{false, true} {
		t.Run(map[bool]string{false: "image-id", true: "repository-digest"}[repository], func(t *testing.T) {
			engine, err := NewEngine(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			workload := "sequential-fixture"
			directory := filepath.Join(engine.Root, "workloads", workload)
			if err = os.MkdirAll(directory, 0700); err != nil {
				t.Fatal(err)
			}
			image := "sha256:" + strings.Repeat("d", 64)
			if repository {
				image = "fixture.invalid/database@" + image
			}
			database := map[string]any{"image": image, "environment": map[string]any{"FIXTURE": "ordinary-$literal", CoveProject: "explicit-project"}}
			read := func(path string, all bool) map[string]any {
				t.Helper()
				var output bytes.Buffer
				args := []string{"docker", "compose", "--project-name", engine.composeProject(workload), "--file", path}
				if all {
					args = append(args, "--profile", "*")
				}
				if err := RunCommand(t.Context(), directory, append(args, "config", "--format", "json"), nil, &output); err != nil {
					t.Fatal(err, output.String())
				}
				var result map[string]any
				if err := json.Unmarshal(output.Bytes(), &result); err != nil {
					t.Fatal(err)
				}
				return result
			}
			hash := func(path string) string {
				t.Helper()
				var output bytes.Buffer
				if err := RunCommand(t.Context(), directory, []string{"docker", "compose", "--project-name", engine.composeProject(workload), "--file", path, "config", "--hash", "database"}, nil, &output); err != nil {
					t.Fatal(err, output.String())
				}
				return output.String()
			}
			engine.Run = func(ctx context.Context, dir string, args, env []string, out io.Writer) error {
				if len(args) > 1 && args[1] == "compose" {
					return RunCommand(ctx, dir, args, env, out)
				}
				if len(args) > 1 && args[1] == "ps" {
					for _, arg := range args {
						if strings.Contains(arg, "service=check") {
							t.Fatal("inactive helper inspected as a serving container")
						}
					}
					_, err := io.WriteString(out, "ordinary-fixture-container")
					return err
				}
				if len(args) > 1 && args[1] == "inspect" {
					_, err := io.WriteString(out, "sha256:"+strings.Repeat("d", 64))
					return err
				}
				if len(args) > 2 && args[1] == "image" && args[2] == "tag" {
					return nil
				}
				if len(args) > 2 && args[1] == "image" && args[2] == "inspect" {
					_, err := io.WriteString(out, "sha256:"+strings.Repeat("d", 64))
					return err
				}
				return errors.New("unexpected fixture command")
			}
			firstHash := ""
			firstSnapshot := ""
			for _, id := range []string{"initial", "update-one", "update-two"} {
				request := Request{ID: id, Workload: workload, Action: "deploy", Compose: "services: {}", BuiltinDefaults: map[string]string{CoveRelease: id, CoveProject: "ordinary-project"}, Environment: map[string]string{CoveRelease: id, CoveProject: "ordinary-project"}, Limits: map[string]ServiceLimits{"app": {CPUs: 0.5}}}
				if _, err := engine.Submit(request); err != nil {
					t.Fatal(err)
				}
				requested := filepath.Join(directory, id+".source.json")
				config := map[string]any{"services": map[string]any{"database": database, "app": map[string]any{"image": "fixture.invalid/app:" + id}, "check": map[string]any{"image": "sha256:" + strings.Repeat("a", 64), "profiles": []string{"checks"}, "network_mode": "none", "command": []string{"true"}}}}
				config["services"].(map[string]any)["optional-check"] = map[string]any{"image": "fixture.invalid/optional:latest", "profiles": []string{"optional"}, "command": []string{"true"}}
				encoded, err := json.Marshal(config)
				if err != nil {
					t.Fatal(err)
				}
				var source map[string]any
				if err := json.Unmarshal(encoded, &source); err != nil {
					t.Fatal(err)
				}
				if err := writeJSON(requested, literalCompose(source)); err != nil {
					t.Fatal(err)
				}
				args := []string{"docker", "compose", "--project-name", engine.composeProject(workload), "--file", requested}
				env := []string{CoveRelease + "=" + id, CoveProject + "=ordinary-project"}
				prepared, err := engine.prepareBuiltinEnvironment(t.Context(), request, directory, args, env)
				if err != nil {
					t.Fatal(err)
				}
				args[5] = prepared
				final, err := engine.prepareLimits(t.Context(), request, directory, args, env, io.Discard)
				if err != nil {
					t.Fatal(err)
				}
				args[5] = final
				resolved := read(final, true)
				services := resolved["services"].(map[string]any)
				if services["check"] == nil || read(final, false)["services"].(map[string]any)["check"] != nil {
					t.Fatal("helper lost or activated after limits")
				}
				dbEnv := services["database"].(map[string]any)["environment"].(map[string]any)
				if dbEnv[CoveProject] != "explicit-project" || dbEnv[CoveRelease] != "initial" {
					t.Fatal("unchanged database metadata changed", dbEnv)
				}
				if services["app"].(map[string]any)["environment"].(map[string]any)[CoveRelease] != id {
					t.Fatal("changed app metadata stale")
				}
				if firstHash == "" {
					firstHash = hash(final)
				} else if hash(final) != firstHash {
					t.Fatal("sequential update changed database hash")
				}
				state, err := engine.captureRelease(t.Context(), request, directory, args, env)
				if err != nil {
					t.Fatal(err)
				}
				if !repository && hash(state.ComposePath) != firstHash {
					t.Fatal("rollback snapshot changes raw image-ID database hash")
				}
				retained := read(state.ComposePath, true)["services"].(map[string]any)
				if retained["check"] == nil || read(state.ComposePath, false)["services"].(map[string]any)["check"] != nil {
					t.Fatal("retained helper lost or activated")
				}
				if retained["optional-check"] != nil {
					t.Fatal("unverified mutable inactive helper changed existing snapshot behavior")
				}
				if retained["database"].(map[string]any)["image"] != "sha256:"+strings.Repeat("d", 64) {
					t.Fatal("retained database image broke raw-ID snapshot consumers")
				}
				if firstSnapshot == "" {
					firstSnapshot = state.ComposePath
				}
				if err := writeJSON(filepath.Join(directory, "current.json"), state); err != nil {
					t.Fatal(err)
				}
			}
			if !repository && hash(firstSnapshot) != firstHash {
				t.Fatal("original rollback snapshot modified")
			}
		})
	}
}

func TestBuiltinPreservationHonorsSavedOverrideTransitions(t *testing.T) {
	for _, composeOverride := range []bool{false, true} {
		t.Run(map[bool]string{false: "saved", true: "compose-explicit"}[composeOverride], func(t *testing.T) {
			engine := &Engine{Root: t.TempDir()}
			directory := filepath.Join(engine.Root, "workloads", "fixture")
			if err := os.MkdirAll(directory, 0700); err != nil {
				t.Fatal(err)
			}
			requested := filepath.Join(directory, "source.json")
			service := map[string]any{"image": "sha256:" + strings.Repeat("a", 64)}
			if composeOverride {
				service["environment"] = map[string]string{CoveURL: "compose-value"}
			}
			raw, err := json.Marshal(map[string]any{"services": map[string]any{"app": service}})
			if err != nil {
				t.Fatal(err)
			}
			engine.Run = func(_ context.Context, _ string, args, _ []string, out io.Writer) error {
				var path string
				for i, arg := range args {
					if arg == "--file" {
						path = args[i+1]
					}
				}
				data := raw
				if path != requested {
					var err error
					data, err = os.ReadFile(path)
					if err != nil {
						return err
					}
				}
				_, err := out.Write(data)
				return err
			}
			steps := []struct {
				id       string
				override *string
				fallback string
			}{{"initial", nil, "default"}, {"add", ptrBuiltinFixture("old-$literal"), "default"}, {"change", ptrBuiltinFixture("new-$$literal"), "default"}, {"empty", ptrBuiltinFixture(""), "default"}, {"equal-default", ptrBuiltinFixture("default"), "default"}, {"remove", nil, "default"}, {"default-change", nil, "new-default"}}
			for _, step := range steps {
				saved := map[string]string{}
				if step.override != nil {
					saved[CoveURL] = *step.override
				}
				defaults := map[string]string{CoveRelease: step.id, CoveURL: step.fallback}
				env, public := mergeBuiltinDefaults(saved, defaults)
				request := Request{ID: step.id, Workload: "fixture", BuiltinDefaults: defaults, Environment: env, resolvedPublicBuiltins: public}
				path, err := engine.prepareBuiltinEnvironment(t.Context(), request, directory, []string{"docker", "compose", "--file", requested}, nil)
				if err != nil {
					t.Fatal(err)
				}
				data, err := os.ReadFile(path)
				if err != nil {
					t.Fatal(err)
				}
				var config struct {
					Services map[string]struct {
						Environment map[string]string `json:"environment"`
					} `json:"services"`
				}
				if err := unmarshalCompose(data, &config); err != nil {
					t.Fatal(err)
				}
				wantRelease := step.id
				wantURL := step.fallback
				if step.override != nil {
					wantURL = *step.override
				}
				if step.id == "default-change" {
					wantRelease = "remove"
					wantURL = "default"
				}
				if composeOverride {
					wantRelease = "initial"
					wantURL = "compose-value"
				}
				if got := config.Services["app"].Environment; got[CoveRelease] != wantRelease || got[CoveURL] != wantURL {
					t.Fatalf("%s override precedence: got %#v", step.id, got)
				}
				if err := writeJSON(filepath.Join(directory, "current.json"), deployedState{ComposePath: path}); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func ptrBuiltinFixture(value string) *string { return &value }
