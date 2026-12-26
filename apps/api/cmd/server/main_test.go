package main

import "testing"

func TestEnvFallback(t *testing.T) {
	t.Setenv("CTW_TEST_ENV", "")
	if got := env("CTW_TEST_ENV", "8090"); got != "8090" {
		t.Fatalf("fallback env = %q", got)
	}
	t.Setenv("CTW_TEST_ENV", "9090")
	if got := env("CTW_TEST_ENV", "8090"); got != "9090" {
		t.Fatalf("set env = %q", got)
	}
}
