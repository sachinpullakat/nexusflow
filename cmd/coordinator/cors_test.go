package main

import (
	"net/http/httptest"
	"testing"
)

func TestDashboardOrigin(t *testing.T) {
	t.Setenv("DASHBOARD_ORIGIN", "https://console.example")
	for _, origin := range []string{"https://console.example", "https://console.example.attacker.invalid", "null", "http://console.example"} {
		r := httptest.NewRequest("OPTIONS", "/v1/runs", nil)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		(&API{}).ServeHTTP(w, r)
		permitted := origin == "https://console.example"
		if (w.Header().Get("Access-Control-Allow-Origin") == origin) != permitted || (w.Code == 204) != permitted {
			t.Fatal(origin, w.Code)
		}
	}
}
