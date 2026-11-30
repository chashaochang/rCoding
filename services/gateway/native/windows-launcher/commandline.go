package main

func buildWindowsCommandLine(arguments []string) string {
	result := make([]byte, 0)
	for _, argument := range arguments {
		if len(result) > 0 {
			result = append(result, ' ')
		}
		result = appendEscapedWindowsArgument(result, argument)
	}
	return string(result)
}

func appendEscapedWindowsArgument(destination []byte, value string) []byte {
	if len(value) == 0 {
		return append(destination, `""`...)
	}

	needsBackslash := false
	hasSpace := false
	for index := 0; index < len(value); index++ {
		switch value[index] {
		case '"', '\\':
			needsBackslash = true
		case ' ', '\t':
			hasSpace = true
		}
	}

	if !needsBackslash && !hasSpace {
		return append(destination, value...)
	}
	if !needsBackslash {
		destination = append(destination, '"')
		destination = append(destination, value...)
		return append(destination, '"')
	}

	if hasSpace {
		destination = append(destination, '"')
	}
	slashes := 0
	for index := 0; index < len(value); index++ {
		character := value[index]
		switch character {
		default:
			slashes = 0
		case '\\':
			slashes++
		case '"':
			for ; slashes > 0; slashes-- {
				destination = append(destination, '\\')
			}
			destination = append(destination, '\\')
		}
		destination = append(destination, character)
	}
	if hasSpace {
		for ; slashes > 0; slashes-- {
			destination = append(destination, '\\')
		}
		destination = append(destination, '"')
	}
	return destination
}

func exitCodeFromWindows(exitCode uint32) int {
	return int(exitCode)
}
