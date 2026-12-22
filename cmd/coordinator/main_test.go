package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"nexusflow/internal/engine"
	"nexusflow/internal/store"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func fixture(t testing.TB) (*API, context.Context) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to isolated DB")
	}
	c := context.Background()
	d, e := store.Open(c, url)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(d.Close)
	return &API{DB: d, limit: 300, Keys: map[string]User{"a": {"one", "operator"}, "b": {"two", "operator"}, "r": {"one", "reader"}}}, c
}
func call(a *API, k, m, p, b string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r := httptest.NewRequest(m, p, strings.NewReader(b))
	r.Header.Set("Authorization", "Bearer "+k)
	r.Header.Set("Idempotency-Key", "same")
	a.ServeHTTP(w, r)
	return w
}
func TestAuth(t *testing.T) {
	a := &API{limit: 5, Keys: map[string]User{"r": {"one", "reader"}}}
	if call(a, "r", "POST", "/v1/runs", "").Code != 403 || call(a, "bad", "GET", "/v1/runs", "").Code != 401 {
		t.Fatal()
	}
}
func TestRecovery(t *testing.T) {
	root, c := fixture(t)
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err := root.Exec(c, "create schema "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Exec(c, "drop schema "+schema+" cascade") })
	u, _ := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	t.Setenv("TEST_DATABASE_URL", u.String())
	a, c := fixture(t)

	var group sync.WaitGroup
	ids := make(chan string, 8)
	for range 8 {
		group.Go(func() {
			w := call(a, "a", "POST", "/v1/runs", `{"id":"demo","version":1,"tasks":[{"id":"x","type":"delay","retries":2},{"id":"y","type":"delay","depends":["x"]}]}`)
			var r engine.Run
			if json.Unmarshal(w.Body.Bytes(), &r) != nil || r.ID == "" {
				t.Error(w.Body.String())
			}
			ids <- r.ID
		})
	}
	group.Wait()
	close(ids)
	id := <-ids
	for v := range ids {
		if v != id {
			t.Fatal(v)
		}
	}
	if t.Failed() {
		return
	}
	p := "/v1/runs/" + id
	for _, op := range []string{"", "/history", "/attempts", "/cancel"} {
		m := "GET"
		if op == "/cancel" {
			m = "POST"
		}
		if call(a, "b", m, p+op, "").Code != 404 {
			t.Fatal(op)
		}
	}
	jobs := make(chan *engine.Job, 8)
	for range 8 {
		group.Go(func() {
			j, e := a.Claim(c, "lost")
			if e != nil {
				t.Error(e)
			}
			if j != nil {
				jobs <- j
			}
		})
	}
	group.Wait()
	if len(jobs) != 1 {
		t.Fatal(len(jobs))
	}
	old := <-jobs
	a.Close()
	a, c = fixture(t)
	claim := func() *engine.Job {
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			j, e := a.Claim(c, "new")
			if e != nil {
				t.Fatal(e)
			}
			if j != nil {
				return j
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatal("no job")
		return nil
	}
	start := time.Now()
	fresh := claim()
	t.Log("recovery", time.Since(start))
	if fresh.Attempt != 2 {
		t.Fatal(fresh)
	}
	if ok, e := a.Update(c, *old, false, "", ""); ok || e != nil {
		t.Fatal(ok, e)
	}
	for _, why := range []string{"transient", "", ""} {
		if ok, e := a.Update(c, *fresh, false, "", why); !ok || e != nil {
			t.Fatal(ok, e)
		}
		if fresh.Task.ID == "x" {
			fresh = claim()
		}
	}
	r, e := a.Get(c, "one", id)
	if e != nil || r.State != "SUCCEEDED" {
		t.Fatal(r, e)
	}
	if m, e := a.stats(c, "one"); e != nil || m["expired"] < 1 {
		t.Fatal(m, e)
	}
}
