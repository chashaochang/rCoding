//go:build windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

const (
	createSuspended          = 0x00000004
	createUnicodeEnvironment = 0x00000400
	createNoWindow           = 0x08000000
)

func main() {
	os.Exit(runLauncher(os.Args))
}

func runLauncher(arguments []string) int {
	if len(arguments) != 2 {
		logLauncherError(
			filepath.Join(
				os.TempDir(),
				"rcoding-windows-launcher-error.log",
			),
			fmt.Errorf("expected exactly one launcher config path"),
		)
		return 2
	}

	configPath := arguments[1]
	config, err := loadConfig(configPath)
	if err != nil {
		logLauncherError(fallbackErrorLogPath(configPath), err)
		return 2
	}

	exitCode, err := startAndWait(config)
	if err != nil {
		logLauncherError(config.ErrorLogPath, err)
		return 1
	}
	return exitCode
}

func startAndWait(config LauncherConfig) (int, error) {
	if err := os.MkdirAll(
		filepath.Dir(config.OutputLogPath),
		0o755,
	); err != nil {
		return 0, fmt.Errorf("create output log directory: %w", err)
	}
	if err := os.MkdirAll(
		filepath.Dir(config.ErrorLogPath),
		0o755,
	); err != nil {
		return 0, fmt.Errorf("create error log directory: %w", err)
	}

	outputLog, err := os.OpenFile(
		config.OutputLogPath,
		os.O_CREATE|os.O_APPEND|os.O_WRONLY,
		0o600,
	)
	if err != nil {
		return 0, fmt.Errorf("open output log: %w", err)
	}
	defer outputLog.Close()

	errorLog, err := os.OpenFile(
		config.ErrorLogPath,
		os.O_CREATE|os.O_APPEND|os.O_WRONLY,
		0o600,
	)
	if err != nil {
		return 0, fmt.Errorf("open error log: %w", err)
	}
	defer errorLog.Close()

	nullInput, err := os.OpenFile("NUL", os.O_RDONLY, 0)
	if err != nil {
		return 0, fmt.Errorf("open NUL input: %w", err)
	}
	defer nullInput.Close()

	inheritedHandles := []syscall.Handle{
		syscall.Handle(nullInput.Fd()),
		syscall.Handle(outputLog.Fd()),
		syscall.Handle(errorLog.Fd()),
	}
	for _, handle := range inheritedHandles {
		if err := syscall.SetHandleInformation(
			handle,
			syscall.HANDLE_FLAG_INHERIT,
			syscall.HANDLE_FLAG_INHERIT,
		); err != nil {
			return 0, fmt.Errorf("mark log handle inheritable: %w", err)
		}
		defer syscall.SetHandleInformation(
			handle,
			syscall.HANDLE_FLAG_INHERIT,
			0,
		)
	}

	jobHandle, err := createKillOnCloseJob()
	if err != nil {
		return 0, err
	}
	defer syscall.CloseHandle(jobHandle)

	nodePath, err := syscall.UTF16PtrFromString(config.NodePath)
	if err != nil {
		return 0, fmt.Errorf("encode node path: %w", err)
	}
	commandLine, err := syscall.UTF16PtrFromString(
		buildWindowsCommandLine(buildNodeArguments(config)),
	)
	if err != nil {
		return 0, fmt.Errorf("encode node command line: %w", err)
	}
	workingDirectory, err := syscall.UTF16PtrFromString(
		config.WorkingDirectory,
	)
	if err != nil {
		return 0, fmt.Errorf("encode working directory: %w", err)
	}

	startupInfo := syscall.StartupInfo{
		Cb:        uint32(unsafe.Sizeof(syscall.StartupInfo{})),
		Flags:     syscall.STARTF_USESTDHANDLES,
		StdInput:  inheritedHandles[0],
		StdOutput: inheritedHandles[1],
		StdErr:    inheritedHandles[2],
	}
	processInformation := syscall.ProcessInformation{}
	creationFlags := uint32(
		createSuspended |
			createUnicodeEnvironment |
			createNoWindow,
	)
	if err := syscall.CreateProcess(
		nodePath,
		commandLine,
		nil,
		nil,
		true,
		creationFlags,
		nil,
		workingDirectory,
		&startupInfo,
		&processInformation,
	); err != nil {
		return 0, fmt.Errorf("CreateProcessW failed: %w", err)
	}
	defer syscall.CloseHandle(processInformation.Process)
	defer syscall.CloseHandle(processInformation.Thread)

	if err := addProcessToJob(
		jobHandle,
		processInformation.Process,
	); err != nil {
		_ = syscall.TerminateProcess(processInformation.Process, 1)
		return 0, err
	}
	if err := resumeProcessThread(processInformation.Thread); err != nil {
		_ = syscall.TerminateProcess(processInformation.Process, 1)
		return 0, err
	}

	waitResult, err := syscall.WaitForSingleObject(
		processInformation.Process,
		syscall.INFINITE,
	)
	if err != nil {
		return 0, fmt.Errorf("WaitForSingleObject failed: %w", err)
	}
	if waitResult != syscall.WAIT_OBJECT_0 {
		return 0, fmt.Errorf(
			"WaitForSingleObject returned unexpected result: %d",
			waitResult,
		)
	}

	var exitCode uint32
	if err := syscall.GetExitCodeProcess(
		processInformation.Process,
		&exitCode,
	); err != nil {
		return 0, fmt.Errorf("GetExitCodeProcess failed: %w", err)
	}
	return exitCodeFromWindows(exitCode), nil
}

func logLauncherError(logPath string, launcherErr error) {
	if err := os.MkdirAll(filepath.Dir(logPath), 0o755); err != nil {
		return
	}
	logFile, err := os.OpenFile(
		logPath,
		os.O_CREATE|os.O_APPEND|os.O_WRONLY,
		0o600,
	)
	if err != nil {
		return
	}
	defer logFile.Close()
	_, _ = fmt.Fprintf(
		logFile,
		"%s [windows-launcher] %v\r\n",
		time.Now().UTC().Format(time.RFC3339),
		launcherErr,
	)
}
