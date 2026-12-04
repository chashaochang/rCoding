package main

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestLoadConfigAcceptsAbsoluteWindowsPaths(t *testing.T) {
	tempDirectory := t.TempDir()
	configPath := filepath.Join(tempDirectory, "windows-launcher.json")
	payload := `{
  "version": 1,
  "nodePath": "C:\\Program Files\\nodejs\\node.exe",
  "cliPath": "C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\@rcoding-lab\\gateway\\dist\\cli.js",
  "workingDirectory": "C:\\Users\\alice",
  "outputLogPath": "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data\\logs\\service.log",
  "errorLogPath": "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data\\logs\\service-error.log"
}`
	if err := os.WriteFile(configPath, []byte(payload), 0o600); err != nil {
		t.Fatal(err)
	}

	config, err := loadConfig(configPath)
	if err != nil {
		t.Fatalf("loadConfig returned error: %v", err)
	}
	if config.Version != 1 {
		t.Fatalf("Version = %d, want 1", config.Version)
	}
	if config.NodePath != `C:\Program Files\nodejs\node.exe` {
		t.Fatalf("NodePath = %q", config.NodePath)
	}
}

func TestValidateConfigRejectsRelativePaths(t *testing.T) {
	base := LauncherConfig{
		Version:          1,
		NodePath:         `C:\Program Files\nodejs\node.exe`,
		CLIPath:          `C:\Users\alice\gateway\dist\cli.js`,
		WorkingDirectory: `C:\Users\alice`,
		OutputLogPath:    `C:\Users\alice\gateway\data\logs\service.log`,
		ErrorLogPath:     `C:\Users\alice\gateway\data\logs\service-error.log`,
	}

	tests := []struct {
		name   string
		mutate func(*LauncherConfig)
		field  string
	}{
		{
			name: "unsupported version",
			mutate: func(config *LauncherConfig) {
				config.Version = 2
			},
			field: "version",
		},
		{
			name: "relative node",
			mutate: func(config *LauncherConfig) {
				config.NodePath = `node.exe`
			},
			field: "nodePath",
		},
		{
			name: "relative cli",
			mutate: func(config *LauncherConfig) {
				config.CLIPath = `dist\cli.js`
			},
			field: "cliPath",
		},
		{
			name: "relative working directory",
			mutate: func(config *LauncherConfig) {
				config.WorkingDirectory = `.`
			},
			field: "workingDirectory",
		},
		{
			name: "relative output log",
			mutate: func(config *LauncherConfig) {
				config.OutputLogPath = `logs\service.log`
			},
			field: "outputLogPath",
		},
		{
			name: "relative error log",
			mutate: func(config *LauncherConfig) {
				config.ErrorLogPath = `logs\service-error.log`
			},
			field: "errorLogPath",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			config := base
			test.mutate(&config)
			err := validateConfig(config)
			if err == nil {
				t.Fatal("validateConfig returned nil error")
			}
			if !strings.Contains(err.Error(), test.field) {
				t.Fatalf("error %q does not mention %q", err, test.field)
			}
		})
	}
}

func TestValidateConfigAcceptsUNCPaths(t *testing.T) {
	config := LauncherConfig{
		Version:          1,
		NodePath:         `\\server\tools\node.exe`,
		CLIPath:          `\\server\gateway\dist\cli.js`,
		WorkingDirectory: `\\server\workspace`,
		OutputLogPath:    `\\server\logs\service.log`,
		ErrorLogPath:     `\\server\logs\service-error.log`,
	}

	if err := validateConfig(config); err != nil {
		t.Fatalf("validateConfig returned error: %v", err)
	}
}

func TestBuildNodeArguments(t *testing.T) {
	config := LauncherConfig{
		NodePath: `C:\Program Files\nodejs\node.exe`,
		CLIPath:  `C:\Users\李明\gateway & tools\dist\cli.js`,
	}

	got := buildNodeArguments(config)
	want := []string{
		`C:\Program Files\nodejs\node.exe`,
		`C:\Users\李明\gateway & tools\dist\cli.js`,
		"service",
		"run",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("buildNodeArguments() = %#v, want %#v", got, want)
	}
}

func TestFallbackErrorLogPath(t *testing.T) {
	configPath := filepath.Join(
		"C:",
		"Users",
		"alice",
		"AppData",
		"Local",
		"rCoding",
		"Gateway",
		"windows-launcher.json",
	)

	got := fallbackErrorLogPath(configPath)
	want := filepath.Join(
		filepath.Dir(configPath),
		"windows-launcher-error.log",
	)
	if got != want {
		t.Fatalf("fallbackErrorLogPath() = %q, want %q", got, want)
	}
}
