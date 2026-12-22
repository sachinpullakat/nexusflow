package store

import (
	"net/url"
	"testing"
)

func TestRequireTLS(t *testing.T) {
	for _, mode := range []string{"", "disable", "prefer", "verify-full", "verify-ca"} {
		result, e := tlsURL("postgres://db/work?application_name=worker&sslmode=" + mode)
		if e != nil {
			t.Fatal(e)
		}
		u, _ := url.Parse(result)
		want := "require"
		if mode == "verify-full" || mode == "verify-ca" {
			want = mode
		}
		if u.Query().Get("sslmode") != want || u.Query().Get("application_name") != "worker" {
			t.Fatal("unexpected mode")
		}
	}
	if _, err := tlsURL("host=db"); err == nil {
		t.Fatal("expected error")
	}
}
