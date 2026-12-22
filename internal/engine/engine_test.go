package engine

import (
	"context"
	"testing"
	"time"
)

func sample() Definition {
	return Definition{ID: "x", Version: 1, Tasks: []Task{{ID: "b", Type: "delay", Depends: []string{"a"}}, {ID: "a", Type: "delay", Retries: 1}, {ID: "c", Type: "delay"}}}
}
func TestGraph(t *testing.T) {
	d := sample()
	q, e := d.Order()
	if e != nil || q[2] != "b" {
		t.Fatal(q)
	}
	for _, p := range []string{"missing", "b"} {
		d.Tasks[1].Depends = []string{p}
		if _, e = d.Order(); e == nil {
			t.Fatal(p)
		}
	}
	d = sample()
	d.Tasks[1].ID = "b"
	if _, e = d.Order(); e == nil {
		t.Fatal()
	}
}
func TestFence(t *testing.T) {
	n := time.Now()
	r, _ := New("r", sample(), n)
	a, c := r.Claim("1", n), r.Claim("2", n)
	if r.Best() != nil || !r.Update(*c, false, "", "", n) {
		t.Fatal()
	}
	n = n.Add(Lease)
	if r.Update(*a, false, "", "", n) || r.Slots["a"].State != "RETRY_WAIT" {
		t.Fatal()
	}
	n = n.Add(time.Second)
	b := r.Claim("3", n)
	if r.Update(*a, false, "", "", n) || !r.Update(*b, false, "", "", n) || r.Best().ID != "b" {
		t.Fatal()
	}
	r.Stop("CANCELLED", "", n)
	if r.Best() != nil {
		t.Fatal()
	}
	defer func() {
		if recover() == nil {
			t.Fatal()
		}
	}()
	r.move("b", "READY", "", n)
}
func TestTimeout(t *testing.T) {
	n := time.Now()
	r, _ := New("r", sample(), n)
	j := r.Claim("x", n)
	r.Refresh(n.Add(time.Minute))
	if r.Events[len(r.Events)-1].Reason != "timeout" {
		t.Fatal()
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	j.Task.Delay = 100
	if _, why := j.Execute(ctx); why == "" {
		t.Fatal()
	}
	if d := Retry(Task{}, 2); d < 100*time.Millisecond || d > 200*time.Millisecond {
		t.Fatal(d)
	}
}
func BenchmarkOrder(b *testing.B) {
	d := sample()
	for b.Loop() {
		d.Order()
	}
}
func TestLimitsAndFailure(t *testing.T) {
	for _, s := range []string{"", "x/y", "é", "a b"} {
		if valid(s) {
			t.Fatal(s)
		}
	}
	n := time.Now()
	d := sample()
	d.Tasks[2].Priority = 3
	r, _ := New("run", d, n)
	j := r.Claim("w", n)
	if j.Task.ID != "c" || !r.Update(*j, true, "", "", n.Add(5*time.Second)) {
		t.Fatal(j)
	}
	if !r.Update(*j, false, "", "fail", n.Add(7*time.Second)) || r.State != "FAILED" || r.Slots["b"].State != "CANCELLED" {
		t.Fatal(r)
	}
	d.Timeout = 1
	r, _ = New("run", d, n)
	r.Refresh(n.Add(time.Second))
	if r.State != "FAILED" {
		t.Fatal()
	}
}
func TestHandlers(t *testing.T) {
	for _, kind := range []string{"report", "transform", "notify", "inventory", "payment", "transient", "fail"} {
		j := Job{Task: Task{Type: kind, Input: "hello"}, Attempt: 2}
		out, why := j.Execute(context.Background())
		if (kind == "fail") != (why != "") || kind != "fail" && out == "" || kind == "transform" && out != "HELLO" {
			t.Fatal(kind, out, why)
		}
	}
}
