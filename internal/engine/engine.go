package engine

import (
	"context"
	"errors"
	"math/rand/v2"

	"strings"
	"time"
)

type Definition struct {
	ID               string
	Version, Timeout int
	Tasks            []Task
}
type Task struct {
	ID, Type, Input                                      string
	Depends                                              []string
	Priority, Retries, Backoff, Timeout, Delay, Failures int
}
type Slot struct {
	State, Worker, Output string
	Attempt               int
	Until, Deadline       time.Time
}
type Event struct {
	At                          time.Time
	Task, State, Worker, Reason string
	Attempt                     int
}
type Run struct {
	TraceParent      string
	ID               string
	Definition       `json:"Workflow"`
	State            string
	Slots            map[string]*Slot
	Events           []Event
	Created, Updated time.Time
}

func valid(s string) bool {
	if len(s) == 0 || len(s) > 64 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

var invalid = errors.New("invalid workflow")

func (d Definition) Order() ([]string, error) {
	if !valid(d.ID) || d.Version < 1 || d.Timeout < 0 || d.Timeout > 86400 || len(d.Tasks) < 1 || len(d.Tasks) > 128 {
		return nil, invalid
	}
	n := map[string]int{}
	children := map[string][]string{}
	q := make([]string, 0, len(d.Tasks))
	for _, t := range d.Tasks {
		switch t.Type {
		case "payment", "inventory", "transform", "report", "notify", "delay", "transient", "fail":
		default:
			return nil, invalid
		}
		if _, ok := n[t.ID]; ok || !valid(t.ID) || t.Retries < 0 || t.Retries > 12 || t.Timeout < 0 || t.Timeout > 3600 || t.Delay < 0 || t.Delay > 3600000 || t.Backoff < 0 || t.Backoff > 60000 || t.Failures < 0 {
			return nil, invalid
		}
		n[t.ID] = len(t.Depends)
		if n[t.ID] == 0 {
			q = append(q, t.ID)
		}
		seen := map[string]bool{}
		for _, p := range t.Depends {
			if seen[p] {
				return nil, invalid
			}
			seen[p] = true
			children[p] = append(children[p], t.ID)
		}
	}
	for i := 0; i < len(q); i++ {
		for _, c := range children[q[i]] {
			n[c]--
			if n[c] == 0 {
				q = append(q, c)
			}
		}
	}
	if len(q) != len(n) {
		return nil, invalid
	}
	return q, nil
}
func New(id string, d Definition, now time.Time) (*Run, error) {
	if _, err := d.Order(); err != nil {
		return nil, err
	}
	r := &Run{ID: id, Definition: d, Created: now, Updated: now, State: "PENDING", Slots: map[string]*Slot{}}
	for _, t := range d.Tasks {
		r.Slots[t.ID] = &Slot{State: "PENDING"}
	}
	r.move("", "RUNNING", "", now)
	r.Refresh(now)
	return r, nil
}

var edges = map[string]string{"PENDING": "READY CANCELLED", "READY": "LEASED CANCELLED", "LEASED": "RUNNING CANCELLED RETRY_WAIT FAILED", "RUNNING": "SUCCEEDED FAILED RETRY_WAIT CANCELLED", "RETRY_WAIT": "READY CANCELLED"}

func (r *Run) move(id, to, why string, now time.Time) {
	e := Event{At: now, Task: id, State: to, Reason: why}
	if id == "" {
		if !(r.State == "PENDING" && to == "RUNNING" || r.State == "RUNNING" && (to == "FAILED" || to == "CANCELLED" || to == "SUCCEEDED")) {
			panic("workflow transition")
		}
		r.State = to
	} else {
		s := r.Slots[id]
		if !strings.Contains(" "+edges[s.State]+" ", " "+to+" ") {
			panic("task transition")
		}
		s.State = to
		e.Worker = s.Worker
		e.Attempt = s.Attempt
	}
	r.Events = append(r.Events, e)
	r.Updated = now
}
func (r *Run) Stop(state, reason string, now time.Time) {
	if r.State != "RUNNING" {
		return
	}
	for id, s := range r.Slots {
		if edges[s.State] != "" {
			r.move(id, "CANCELLED", reason, now)
		}
	}
	r.move("", state, reason, now)
}
func seconds(n, def int) time.Duration {
	if n == 0 {
		n = def
	}
	return time.Duration(n) * time.Second
}
func Retry(t Task, a int) time.Duration {
	b := min(60000, max(100, t.Backoff)<<(a-1))
	return time.Duration(b/2+rand.IntN(b/2+1)) * time.Millisecond
}
func (r *Run) finish(t Task, out, why string, now time.Time) {
	s := r.Slots[t.ID]
	if why == "" {
		s.Output = out
		r.move(t.ID, "SUCCEEDED", "", now)
	} else if s.Attempt <= t.Retries {
		s.Until = now.Add(Retry(t, s.Attempt))
		r.move(t.ID, "RETRY_WAIT", why, now)
	} else {
		r.move(t.ID, "FAILED", why, now)
		r.Stop("FAILED", why, now)
	}
}
func (r *Run) Refresh(now time.Time) {
	if r.State != "RUNNING" {
		return
	}
	if !now.Before(r.Created.Add(seconds(r.Timeout, 3600))) {
		r.Stop("FAILED", "workflow timeout", now)
		return
	}
	done := true
	for _, t := range r.Tasks {
		s := r.Slots[t.ID]
		switch s.State {
		case "PENDING":
			ready := true
			for _, p := range t.Depends {
				ready = ready && r.Slots[p].State == "SUCCEEDED"
			}
			if ready {
				r.move(t.ID, "READY", "", now)
			}
		case "RETRY_WAIT":
			if !now.Before(s.Until) {
				r.move(t.ID, "READY", "", now)
			}
		case "RUNNING", "LEASED":
			if !now.Before(s.Deadline) {
				r.finish(t, "", "timeout", now)
			} else if !now.Before(s.Until) {
				r.finish(t, "", "lease expired", now)
			}
		}
		if r.State != "RUNNING" {
			return
		}
		done = done && s.State == "SUCCEEDED"
	}
	if done {
		r.move("", "SUCCEEDED", "", now)
	}
}
func (r *Run) Best() *Task {
	var best *Task
	for i, t := range r.Tasks {
		if r.Slots[t.ID].State == "READY" && (best == nil || t.Priority > best.Priority) {
			best = &r.Tasks[i]
		}
	}
	return best
}

const Lease = 6 * time.Second

type Job struct {
	TraceParent string
	Run, Worker string
	Task        Task
	Attempt     int
}

func (r *Run) Claim(worker string, now time.Time) *Job {
	r.Refresh(now)
	t := r.Best()
	if t == nil {
		return nil
	}
	s := r.Slots[t.ID]
	s.Attempt++
	s.Worker = worker
	s.Until = now.Add(Lease)
	s.Deadline = now.Add(seconds(t.Timeout, 60))
	r.move(t.ID, "LEASED", "", now)
	r.move(t.ID, "RUNNING", "", now)
	return &Job{r.TraceParent, r.ID, worker, *t, s.Attempt}
}
func (r *Run) Update(j Job, renew bool, out, why string, now time.Time) bool {
	r.Refresh(now)
	s := r.Slots[j.Task.ID]
	if r.ID != j.Run || s == nil || s.State != "RUNNING" || s.Attempt != j.Attempt || s.Worker != j.Worker {
		return false
	}
	if renew {
		s.Until = now.Add(Lease)
	} else {
		r.finish(j.Task, out, why, now)
		r.Refresh(now)
	}
	return true
}
func (j Job) Execute(ctx context.Context) (string, string) {
	t := j.Task
	ctx, cancel := context.WithTimeout(ctx, seconds(t.Timeout, 60))
	defer cancel()
	select {
	case <-ctx.Done():
		return "", ctx.Err().Error()
	case <-time.After(time.Duration(t.Delay) * time.Millisecond):
	}
	switch t.Type {
	case "fail":
		return "", "permanent failure"
	case "transient":
		if j.Attempt <= max(1, t.Failures) {
			return "", "transient failure"
		}
	case "transform":
		return strings.ToUpper(t.Input), ""
	case "report":
		return "Report: " + t.Input, ""
	}
	return t.Type + " simulated", ""
}
