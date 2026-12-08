package worker

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"path/filepath"
	"reflect"
	"strings"
)

const (
	CoveFQDN        = "COVE_FQDN"
	CoveURL         = "COVE_URL"
	CoveCommitSHA   = "COVE_COMMIT_SHA"
	CoveBranch      = "COVE_BRANCH"
	CoveEnvironment = "COVE_ENVIRONMENT"
	CoveProject     = "COVE_PROJECT"
	CoveRelease     = "COVE_RELEASE"
)

type BuiltinVariable struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

func BuiltinVariables() []BuiltinVariable {
	return []BuiltinVariable{
		{CoveFQDN, "The first public route's hostname, or empty when no route exists."},
		{CoveURL, "The first public route's HTTPS URL, or empty when no route exists."},
		{CoveCommitSHA, "The checked-out immutable Git commit, or empty for a Compose-only resource."},
		{CoveBranch, "The selected Git branch or tag, or empty for a Compose-only resource."},
		{CoveEnvironment, "The environment name, or empty for project resources."},
		{CoveProject, "The project name."},
		{CoveRelease, "The deployment operation ID."},
	}
}

func validateBuiltins(values map[string]string) error {
	allowed := map[string]bool{}
	for _, definition := range BuiltinVariables() {
		allowed[definition.Name] = true
	}
	for name, value := range values {
		if !allowed[name] || len(value) > 65536 || strings.ContainsRune(value, 0) {
			return errors.New("invalid builtin variable")
		}
	}
	return nil
}

func mergeBuiltinDefaults(environment, defaults map[string]string) (map[string]string, map[string]string) {
	merged := make(map[string]string, len(environment)+len(defaults))
	public := map[string]string{}
	for name, value := range defaults {
		merged[name] = value
		if _, overridden := environment[name]; !overridden {
			public[name] = value
		}
	}
	for name, value := range environment {
		merged[name] = value
	}
	return merged, public
}

func (e *Engine) prepareBuiltinEnvironment(ctx context.Context, r Request, dir string, args, env []string) (string, error) {
	if len(r.BuiltinDefaults) == 0 {
		return "", nil
	}
	resolved := &limitedBuffer{Limit: 2 * 1024 * 1024}
	if err := e.Run(ctx, dir, append(append([]string{}, args...), "--profile", "*", "config", "--format", "json"), env, resolved); err != nil {
		return "", errors.New("could not resolve Compose for builtin variables")
	}
	var config map[string]json.RawMessage
	if err := json.Unmarshal(resolved.data.Bytes(), &config); err != nil {
		return "", err
	}
	var services map[string]map[string]json.RawMessage
	if err := json.Unmarshal(config["services"], &services); err != nil {
		return "", err
	}
	previous, err := e.previousBuiltinServices(ctx, r)
	if err != nil {
		return "", errors.New("could not compare retained Compose for builtin variables")
	}
	retained := map[string]builtinServiceSnapshot{}
	for name, service := range services {
		overrides := map[string]string{}
		var explicit map[string]json.RawMessage
		if raw := service["environment"]; len(raw) > 0 && string(raw) != "null" {
			if err := json.Unmarshal(raw, &explicit); err != nil {
				return "", err
			}
		}
		for key, fallback := range r.BuiltinDefaults {
			if _, exists := explicit[key]; exists {
				continue
			}
			automatic := r.Environment[key] == fallback
			if r.resolvedPublicBuiltins != nil {
				_, automatic = r.resolvedPublicBuiltins[key]
			}
			if !automatic {
				overrides[key] = strings.ReplaceAll(r.Environment[key], "$", "$$")
			}
		}
		source, err := json.Marshal(service)
		if err != nil {
			return "", err
		}
		prior := previous.Builtins[name]
		comparison := prior.Source
		if len(comparison) == 0 {
			comparison = previous.Services[name]
		}
		unchanged, err := unchangedPinnedBuiltinService(service, comparison)
		if err != nil {
			return "", err
		}
		sameOverrides := len(overrides) == 0
		if len(prior.Source) > 0 {
			sameOverrides = maps.Equal(prior.Overrides, overrides)
		}
		// A new resource release must not recreate an unchanged pinned service.
		if unchanged && sameOverrides {
			if len(prior.Source) > 0 {
				if len(prior.Environment) == 0 {
					delete(service, "environment")
				} else {
					service["environment"] = prior.Environment
				}
			}
			retained[name] = builtinServiceSnapshot{Source: source, Environment: service["environment"], Overrides: overrides}
			continue
		}
		environment := map[string]*string{}
		if raw := service["environment"]; len(raw) > 0 && string(raw) != "null" {
			if err := json.Unmarshal(raw, &environment); err != nil {
				return "", err
			}
		}
		for name := range r.BuiltinDefaults {
			if _, explicit := environment[name]; !explicit {
				value := strings.ReplaceAll(r.Environment[name], "$", "$$")
				environment[name] = &value
			}
		}
		raw, err := json.Marshal(environment)
		if err != nil {
			return "", err
		}
		service["environment"] = raw
		// These recipe engines do not translate Compose build arguments.
		injectBuildArgs := r.BuildRecipe == nil || r.BuildRecipe.Service != name || r.BuildRecipe.Engine != "buildpacks" && r.BuildRecipe.Engine != "nixpacks"
		if raw := service["build"]; injectBuildArgs && len(raw) > 0 && string(raw) != "null" {
			var build map[string]json.RawMessage
			if err := json.Unmarshal(raw, &build); err != nil {
				return "", err
			}
			arguments := map[string]*string{}
			if raw := build["args"]; len(raw) > 0 && string(raw) != "null" {
				if err := json.Unmarshal(raw, &arguments); err != nil {
					return "", err
				}
			}
			for name := range r.BuiltinDefaults {
				if _, explicit := arguments[name]; !explicit {
					value := strings.ReplaceAll(r.Environment[name], "$", "$$")
					arguments[name] = &value
				}
			}
			raw, err := json.Marshal(arguments)
			if err != nil {
				return "", err
			}
			build["args"] = raw
			raw, err = json.Marshal(build)
			if err != nil {
				return "", err
			}
			service["build"] = raw
		}
		retained[name] = builtinServiceSnapshot{Source: source, Environment: service["environment"], Overrides: overrides}
	}
	metadata, err := json.Marshal(retained)
	if err != nil {
		return "", err
	}
	// Retain declarative inputs separately from image-pinned runtime snapshots.
	config["x-cove-builtin-services"] = metadata
	raw, err := json.Marshal(services)
	if err != nil {
		return "", err
	}
	config["services"] = raw

	rendered, err := json.Marshal(config)
	if err != nil {
		return "", err
	}
	var snapshot map[string]any
	if err := unmarshalCompose(rendered, &snapshot); err != nil {
		return "", err
	}
	path := filepath.Join(dir, "builtin-"+r.ID+".json")
	return path, writeJSON(path, literalCompose(snapshot))
}

func unchangedPinnedBuiltinService(service map[string]json.RawMessage, retained json.RawMessage) (bool, error) {
	if len(retained) == 0 || len(service["build"]) > 0 || len(service["image"]) == 0 {
		return false, nil
	}
	var image string
	if err := json.Unmarshal(service["image"], &image); err != nil {
		return false, err
	}
	if !immutableImageReference(image) {
		return false, nil
	}
	next, err := json.Marshal(service)
	if err != nil {
		return false, err
	}
	var before, after any
	if err = json.Unmarshal(retained, &before); err != nil {
		return false, err
	}
	if err = json.Unmarshal(next, &after); err != nil {
		return false, err
	}
	return reflect.DeepEqual(before, after), nil
}

func immutableImageReference(image string) bool {
	return validateImagePins(map[string]string{"service": image}) == nil
}

type builtinServiceSnapshot struct {
	Source      json.RawMessage   `json:"source"`
	Environment json.RawMessage   `json:"environment,omitempty"`
	Overrides   map[string]string `json:"overrides,omitempty"`
}

type builtinComposeSnapshot struct {
	Services map[string]json.RawMessage        `json:"services"`
	Builtins map[string]builtinServiceSnapshot `json:"x-cove-builtin-services"`
}

func (e *Engine) previousBuiltinServices(ctx context.Context, r Request) (builtinComposeSnapshot, error) {
	var config builtinComposeSnapshot
	if e.Root == "" || r.Workload == "" {
		return config, nil
	}
	current, exists, err := readCurrent(filepath.Join(e.Root, "workloads", r.Workload, "current.json"))
	if err != nil || !exists {
		return config, err
	}
	if current.ComposePath == "" {
		return config, errors.New("retained Compose path missing")
	}
	env := []string{}
	for key, value := range current.Environment {
		env = append(env, key+"="+value)
	}
	resolved := &limitedBuffer{Limit: 2 * 1024 * 1024}
	args := []string{"docker", "compose", "--project-name", e.composeProject(r.Workload), "--file", current.ComposePath, "--profile", "*", "config", "--format", "json"}
	if err = e.Run(ctx, filepath.Dir(current.ComposePath), args, env, resolved); err != nil {
		return config, err
	}
	if err = json.Unmarshal(resolved.data.Bytes(), &config); err != nil {
		return config, err
	}
	if len(config.Services) == 0 {
		return config, errors.New("retained Compose services missing")
	}
	return config, nil
}
