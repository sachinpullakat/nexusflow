package main

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"io"
	"log/slog"
	"net"
	"net/http"
	"nexusflow/internal/engine"
	"nexusflow/internal/store"
	"nexusflow/internal/telemetry"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed index.html
var page string

type User struct{ Tenant, Role string }
type API struct {
	store.DB
	Keys   map[string]User
	mu     sync.Mutex
	counts map[string]int
	minute int64
	limit  int
}

func main() {
	defer telemetry.Init("coordinator")()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	d, e := store.Open(ctx, os.Getenv("DATABASE_URL"))
	if e != nil {
		panic("database unavailable")
	}
	defer d.Close()
	a := &API{DB: d}
	if json.Unmarshal([]byte(os.Getenv("API_KEYS")), &a.Keys) != nil || len(a.Keys) == 0 {
		panic("configure API_KEYS")
	}
	for k, u := range a.Keys {
		if len(k) < 24 || u.Tenant == "" || (u.Role != "reader" && u.Role != "operator") {
			panic("invalid key configuration")
		}
	}
	a.limit, _ = strconv.Atoi(os.Getenv("RPM"))
	if a.limit < 1 {
		a.limit = 300
	}
	addr := os.Getenv("LISTEN")
	if port := os.Getenv("PORT"); addr == "" && port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			panic("invalid PORT")
		}
		addr = net.JoinHostPort("", port)
	}
	if addr == "" {
		addr = "127.0.0.1:8787"
	}
	s := http.Server{Addr: addr, Handler: a, ReadTimeout: 8 * time.Second, IdleTimeout: 60 * time.Second, BaseContext: func(net.Listener) context.Context { return ctx }}
	done := make(chan struct{})
	go func() {
		defer close(done)
		<-ctx.Done()
		drain, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		if s.Shutdown(drain) != nil {
			s.Close()
		}
	}()
	if e = s.ListenAndServe(); e != nil && e != http.ErrServerClosed {
		panic(e)
	}
	<-done
}
func (a *API) allow(k string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	m := time.Now().Unix() / 60
	if a.minute != m {
		a.minute = m
		a.counts = map[string]int{}
	}
	a.counts[k]++
	return a.counts[k] <= a.limit
}
func allowed(d engine.Definition) bool {
	if os.Getenv("DEMO_MODE") == "true" {
		return true
	}
	for _, task := range d.Tasks {
		if task.Type == "fail" || task.Type == "transient" {
			return false
		}
	}
	return true
}
func (a *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/v1/") {
		w.Header().Add("Vary", "Origin")
		if origin := r.Header.Get("Origin"); origin != "" && origin == os.Getenv("DASHBOARD_ORIGIN") && strings.HasPrefix(origin, "https://") {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
			if r.Method == "OPTIONS" {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
	}
	rid := rand.Text()
	c, span := telemetry.HTTP(r, rid)
	defer span.End()
	if strings.HasPrefix(r.URL.Path, "/console/") {
		http.StripPrefix("/console", http.FileServer(http.Dir("web/out"))).ServeHTTP(w, r)
		return
	}
	w.Header().Set("X-Request-ID", rid)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	send := func(v any) { json.NewEncoder(w).Encode(v) }
	fail := func(code int) {
		w.WriteHeader(code)
		send(map[string]string{"error": http.StatusText(code), "request": rid})
	}
	p := r.URL.Path
	switch p {
	case "/":
		if _, err := os.Stat("web/out/index.html"); err == nil {
			http.Redirect(w, r, "/console/", http.StatusFound)
			return
		}
		fallthrough
	case "/classic":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, page)
		return
	case "/health":
		send("ok")
		return
	case "/ready":
		if a.Ping(c) != nil {
			fail(503)
		} else {
			send("ready")
		}
		return
	}
	h := r.Header.Get("Authorization")
	k := strings.TrimPrefix(h, "Bearer ")
	u, ok := a.Keys[k]
	if !ok || k == h {
		fail(401)
		return
	}
	if !a.allow(k) {
		fail(429)
		return
	}
	post := r.Method == "POST"
	if post && u.Role != "operator" {
		fail(403)
		return
	}
	if !post && r.Method != "GET" {
		fail(405)
		return
	}
	tenant := u.Tenant
	if post {
		slog.Info("mutation", "tenant", tenant, "request", rid, "path", p)
	}
	reply := func(v any, e error) {
		switch {
		case e == nil:
			send(v)
		case errors.Is(e, pgx.ErrNoRows):
			fail(404)
		case errors.Is(e, store.Conflict):
			fail(409)
		default:
			fail(503)
		}
	}
	key := r.Header.Get("Idempotency-Key")
	if len(key) > 128 {
		fail(400)
		return
	}
	if post && (p == "/v1/runs" || p == "/v1/workflows") {
		var d engine.Definition
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536))
		dec.DisallowUnknownFields()
		if dec.Decode(&d) != nil || dec.Decode(new(any)) != io.EOF {
			fail(400)
			return
		}
		if !allowed(d) {
			fail(403)
			return
		}
		if _, e := d.Order(); e != nil {
			fail(400)
			return
		}
		if p == "/v1/workflows" {
			_, e := a.Exec(c, "insert into definitions values($1,$2,$3,$4)", tenant, d.ID, d.Version, d)
			if e != nil {
				fail(409)
			} else {
				send(d)
			}
			return
		}
		reply(a.Submit(c, tenant, key, d))
		return
	}
	if !post {
		switch p {
		case "/metrics":
			v, e := a.stats(c, tenant)
			if e != nil {
				fail(503)
				return
			}
			w.Header().Set("Content-Type", "text/plain; version=0.0.4")
			for k, n := range v {
				fmt.Fprintf(w, "nexusflow_%s %v\n", k, n)
			}
			return
		case "/v1/workers":
			reply(a.list(c, "select coalesce(json_agg(w),'[]') from (select *,seen>now()-interval '5 seconds' healthy from workers order by seen desc limit 100) w"))
			return
		case "/v1/runs", "/v1/events":
			offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
			if offset < 0 {
				fail(400)
				return
			}
			for {
				v, e := a.list(c, "select coalesce(json_agg(body),'[]') from (select body from runs where tenant=$1 order by created desc,id limit 30 offset $2) r", tenant, offset)
				if p == "/v1/runs" {
					reply(v, e)
					return
				}
				stats, err := a.stats(c, tenant)
				if e != nil || err != nil {
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				w.Header().Set("X-Accel-Buffering", "no")
				_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Second))
				b, _ := json.Marshal(stats)
				if _, e = fmt.Fprintf(w, "data: {\"runs\":%s,\"stats\":%s}\n\n", v, b); e != nil {
					return
				}
				w.(http.Flusher).Flush()
				select {
				case <-c.Done():
					return
				case <-time.After(time.Second):
				}
			}
		}
	}
	parts := strings.Split(p, "/")
	if !strings.HasPrefix(p, "/v1/runs/") || len(parts) > 5 || parts[3] == "" {
		fail(404)
		return
	}
	id := parts[3]
	run, e := a.Get(c, tenant, id)
	if e != nil {
		reply(nil, e)
		return
	}
	if len(parts) == 4 && !post {
		send(run)
		return
	}
	if len(parts) == 5 {
		switch r.Method + " " + parts[4] {
		case "GET history":
			send(run.Events)
			return
		case "GET attempts":
			events := []engine.Event{}
			for _, ev := range run.Events {
				if ev.Attempt > 0 {
					events = append(events, ev)
				}
			}
			send(events)
			return
		case "POST cancel":
			if run.State != "RUNNING" {
				fail(409)
				return
			}
			reply("cancelled", a.Cancel(c, tenant, id))
			return
		case "POST retry":
			if !allowed(run.Definition) {
				fail(403)
				return
			}
			if run.State != "FAILED" {
				fail(409)
				return
			}
			reply(a.Submit(c, tenant, key, run.Definition))
			return
		}
	}
	fail(404)
}
func (a *API) list(c context.Context, q string, args ...any) (json.RawMessage, error) {
	var v json.RawMessage
	e := a.QueryRow(c, q, args...).Scan(&v)
	return v, e
}
func (a *API) stats(c context.Context, t string) (map[string]float64, error) {
	v, e := a.list(c, `with r as(select body b from runs where tenant=$1), events as(select x from r,jsonb_array_elements(b->'Events') x where x->>'Task'<>'')
select json_build_object('runs',count(*),'running',count(*) filter(where b->>'State'='RUNNING'),'success',count(*) filter(where b->>'State'='SUCCEEDED'),'failed',count(*) filter(where b->>'State'='FAILED'),
'workers',(select count(*) from workers where seen>now()-interval '5 seconds'),
'queue',(select count(*) from r,jsonb_each(b->'Slots') s where s.value->>'State'='READY'),
'latency_seconds',coalesce(avg(extract(epoch from ((b->>'Updated')::timestamptz-(b->>'Created')::timestamptz))) filter(where b->>'State'<>'RUNNING'),0),
'retries',(select count(*) from events where x->>'State'='RETRY_WAIT'),
'expired',(select count(*) from events where x->>'Reason'='lease expired'),
'tasks',(select count(*) from events where x->>'State'='SUCCEEDED'),
'task_failures',(select count(*) from events where x->>'State' in ('FAILED','RETRY_WAIT')),
'busy_slots',(select coalesce(sum(busy),0) from workers where seen>now()-interval '5 seconds'),
'capacity',(select coalesce(sum(capacity),0) from workers where seen>now()-interval '5 seconds'),
'task_latency_seconds',(select coalesce(avg(extract(epoch from (finished-started))),0) from (
 select b->>'ID',x->>'Task',x->>'Attempt',
 min((x->>'At')::timestamptz) filter(where x->>'State'='RUNNING') started,
 max((x->>'At')::timestamptz) filter(where x->>'State' in ('FAILED','RETRY_WAIT','SUCCEEDED')) finished
 from r,jsonb_array_elements(b->'Events') x where x->>'Task'<>''
 group by 1,2,3) attempts),
'tasks_minute',(select count(*) from events where x->>'State'='SUCCEEDED' and (x->>'At')::timestamptz>now()-interval '1 minute')) from r`, t)
	var m map[string]float64
	if e == nil {
		e = json.Unmarshal(v, &m)
	}
	if m != nil && os.Getenv("DEMO_MODE") == "true" {
		m["demo_mode"] = 1
	}
	return m, e
}
