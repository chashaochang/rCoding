//go:build windows

package main

import (
	"fmt"
	"syscall"
	"unsafe"
)

const (
	jobObjectExtendedLimitInformation = 9
	jobObjectLimitKillOnJobClose      = 0x00002000
)

var (
	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	createJobObjectW         = kernel32.NewProc("CreateJobObjectW")
	setInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	assignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
	resumeThread             = kernel32.NewProc("ResumeThread")
)

type jobObjectBasicLimitInformation struct {
	perProcessUserTimeLimit int64
	perJobUserTimeLimit     int64
	limitFlags              uint32
	minimumWorkingSetSize   uintptr
	maximumWorkingSetSize   uintptr
	activeProcessLimit      uint32
	affinity                uintptr
	priorityClass           uint32
	schedulingClass         uint32
}

type ioCounters struct {
	readOperationCount  uint64
	writeOperationCount uint64
	otherOperationCount uint64
	readTransferCount   uint64
	writeTransferCount  uint64
	otherTransferCount  uint64
}

type jobObjectExtendedLimitInformationData struct {
	basicLimitInformation jobObjectBasicLimitInformation
	ioInfo                ioCounters
	processMemoryLimit    uintptr
	jobMemoryLimit        uintptr
	peakProcessMemoryUsed uintptr
	peakJobMemoryUsed     uintptr
}

func createKillOnCloseJob() (syscall.Handle, error) {
	handle, _, callErr := createJobObjectW.Call(0, 0)
	if handle == 0 {
		return 0, windowsCallError("CreateJobObjectW", callErr)
	}

	jobHandle := syscall.Handle(handle)
	information := jobObjectExtendedLimitInformationData{}
	information.basicLimitInformation.limitFlags =
		jobObjectLimitKillOnJobClose
	result, _, callErr := setInformationJobObject.Call(
		handle,
		jobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&information)),
		unsafe.Sizeof(information),
	)
	if result == 0 {
		_ = syscall.CloseHandle(jobHandle)
		return 0, windowsCallError(
			"SetInformationJobObject",
			callErr,
		)
	}
	return jobHandle, nil
}

func addProcessToJob(
	jobHandle syscall.Handle,
	processHandle syscall.Handle,
) error {
	result, _, callErr := assignProcessToJobObject.Call(
		uintptr(jobHandle),
		uintptr(processHandle),
	)
	if result == 0 {
		return windowsCallError("AssignProcessToJobObject", callErr)
	}
	return nil
}

func resumeProcessThread(threadHandle syscall.Handle) error {
	const resumeThreadFailure = 0xffffffff
	result, _, callErr := resumeThread.Call(uintptr(threadHandle))
	if result == resumeThreadFailure {
		return windowsCallError("ResumeThread", callErr)
	}
	return nil
}

func windowsCallError(operation string, callErr error) error {
	if callErr == nil || callErr == syscall.Errno(0) {
		return fmt.Errorf("%s failed", operation)
	}
	return fmt.Errorf("%s failed: %w", operation, callErr)
}
