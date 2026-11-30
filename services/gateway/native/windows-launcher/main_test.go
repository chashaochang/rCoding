package main

import "testing"

func TestBuildWindowsCommandLinePreservesSpacesAndQuotes(t *testing.T) {
	arguments := []string{
		`C:\Program Files\nodejs\node.exe`,
		`C:\Users\李明\O'Brien & Work\dist\cli.js`,
		"service",
		`run"quoted`,
		`C:\trailing slash\`,
	}

	got := buildWindowsCommandLine(arguments)
	want := `"C:\Program Files\nodejs\node.exe" "C:\Users\李明\O'Brien & Work\dist\cli.js" service run\"quoted "C:\trailing slash\\"`
	if got != want {
		t.Fatalf("buildWindowsCommandLine() = %q, want %q", got, want)
	}
}

func TestBuildWindowsCommandLineHandlesEmptyArgument(t *testing.T) {
	got := buildWindowsCommandLine([]string{"node.exe", ""})
	want := `node.exe ""`
	if got != want {
		t.Fatalf("buildWindowsCommandLine() = %q, want %q", got, want)
	}
}

func TestExitCodeFromWindows(t *testing.T) {
	tests := []struct {
		input uint32
		want  int
	}{
		{input: 0, want: 0},
		{input: 1, want: 1},
		{input: 0x7fffffff, want: 0x7fffffff},
		{input: 0xffffffff, want: 0xffffffff},
	}

	for _, test := range tests {
		if got := exitCodeFromWindows(test.input); got != test.want {
			t.Fatalf(
				"exitCodeFromWindows(%d) = %d, want %d",
				test.input,
				got,
				test.want,
			)
		}
	}
}
