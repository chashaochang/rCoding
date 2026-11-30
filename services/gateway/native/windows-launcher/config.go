package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const launcherConfigVersion = 1

type LauncherConfig struct {
	Version          int    `json:"version"`
	NodePath         string `json:"nodePath"`
	CLIPath          string `json:"cliPath"`
	WorkingDirectory string `json:"workingDirectory"`
	OutputLogPath    string `json:"outputLogPath"`
	ErrorLogPath     string `json:"errorLogPath"`
}

func loadConfig(configPath string) (LauncherConfig, error) {
	payload, err := os.ReadFile(configPath)
	if err != nil {
		return LauncherConfig{}, fmt.Errorf("read launcher config: %w", err)
	}

	var config LauncherConfig
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&config); err != nil {
		return LauncherConfig{}, fmt.Errorf("parse launcher config: %w", err)
	}
	if err := ensureJSONEnd(decoder); err != nil {
		return LauncherConfig{}, err
	}
	if err := validateConfig(config); err != nil {
		return LauncherConfig{}, err
	}
	return config, nil
}

func ensureJSONEnd(decoder *json.Decoder) error {
	var extra any
	err := decoder.Decode(&extra)
	if err == io.EOF {
		return nil
	}
	if err != nil {
		return fmt.Errorf("parse launcher config trailer: %w", err)
	}
	return fmt.Errorf("launcher config contains multiple JSON values")
}

func validateConfig(config LauncherConfig) error {
	if config.Version != launcherConfigVersion {
		return fmt.Errorf(
			"unsupported launcher config version: %d",
			config.Version,
		)
	}

	paths := []struct {
		name  string
		value string
	}{
		{name: "nodePath", value: config.NodePath},
		{name: "cliPath", value: config.CLIPath},
		{name: "workingDirectory", value: config.WorkingDirectory},
		{name: "outputLogPath", value: config.OutputLogPath},
		{name: "errorLogPath", value: config.ErrorLogPath},
	}
	for _, candidate := range paths {
		if !isAbsoluteWindowsPath(candidate.value) {
			return fmt.Errorf(
				"%s must be an absolute Windows path",
				candidate.name,
			)
		}
	}
	return nil
}

func isAbsoluteWindowsPath(value string) bool {
	if value == "" || strings.TrimSpace(value) != value {
		return false
	}
	if strings.HasPrefix(value, `\\`) {
		return len(value) > 2
	}
	if len(value) < 3 {
		return false
	}
	drive := value[0]
	return ((drive >= 'A' && drive <= 'Z') ||
		(drive >= 'a' && drive <= 'z')) &&
		value[1] == ':' &&
		(value[2] == '\\' || value[2] == '/')
}

func buildNodeArguments(config LauncherConfig) []string {
	return []string{
		config.NodePath,
		config.CLIPath,
		"service",
		"run",
	}
}

func fallbackErrorLogPath(configPath string) string {
	return filepath.Join(
		filepath.Dir(configPath),
		"windows-launcher-error.log",
	)
}
