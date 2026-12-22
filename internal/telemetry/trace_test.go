package telemetry

import (
	"bytes"
	"context"
	collector "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	"google.golang.org/protobuf/proto"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func TestOTLP(t *testing.T) {
	var mu sync.Mutex
	spans := map[string][]byte{}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var m collector.ExportTraceServiceRequest
		if r.URL.Path != "/v1/traces" || proto.Unmarshal(b, &m) != nil {
			t.Error("invalid OTLP")
		}
		mu.Lock()
		defer mu.Unlock()
		for _, rs := range m.ResourceSpans {
			for _, ss := range rs.ScopeSpans {
				for _, span := range ss.Spans {
					spans[span.Name] = span.TraceId
				}
			}
		}
		w.Header().Set("Content-Type", "application/x-protobuf")
	}))
	defer s.Close()
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", s.URL)
	stop := Init("test")
	c, a := HTTP(httptest.NewRequest("POST", "/v1/runs", nil), "req")
	_, b := Task(context.Background(), Parent(c), "run", "task", 1)
	if a.SpanContext().TraceID() != b.SpanContext().TraceID() {
		t.Error("broken propagation")
	}
	b.End()
	a.End()
	stop()
	mu.Lock()
	defer mu.Unlock()
	if len(spans) != 2 || !bytes.Equal(spans["api.POST"], spans["task.execute"]) {
		t.Fatal(spans)
	}
}
