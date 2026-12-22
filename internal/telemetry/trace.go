package telemetry

import (
	"context"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdk "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
	"log/slog"
	"net/http"
	"os"
	"time"
)

var format = propagation.TraceContext{}

func Init(service string) func() {
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") == "" && os.Getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") == "" {
		return func() {}
	}
	ex, e := otlptracehttp.New(context.Background())
	if e != nil {
		panic("OTLP configuration")
	}
	provider := sdk.NewTracerProvider(sdk.WithBatcher(ex), sdk.WithResource(resource.NewSchemaless(attribute.String("service.name", "nexusflow-"+service))))
	otel.SetTracerProvider(provider)
	return func() {
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if provider.Shutdown(c) != nil {
			slog.Warn("trace shutdown failed")
		}
	}
}
func HTTP(r *http.Request, id string) (context.Context, trace.Span) {
	c := format.Extract(r.Context(), propagation.HeaderCarrier(r.Header))
	return otel.Tracer("nexusflow").Start(c, "api."+r.Method, trace.WithSpanKind(trace.SpanKindServer), trace.WithAttributes(attribute.String("request.id", id)))
}
func Parent(c context.Context) string {
	m := propagation.MapCarrier{}
	format.Inject(c, m)
	return m["traceparent"]
}
func Task(c context.Context, parent, run, task string, attempt int) (context.Context, trace.Span) {
	c = format.Extract(c, propagation.MapCarrier{"traceparent": parent})
	return otel.Tracer("nexusflow").Start(c, "task.execute", trace.WithSpanKind(trace.SpanKindConsumer), trace.WithAttributes(attribute.String("run.id", run), attribute.String("task.id", task), attribute.Int("attempt", attempt)))
}
