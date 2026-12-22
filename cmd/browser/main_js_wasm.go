// The demo is isolated in a dedicated browser worker. Only this loop mutates
// the execution. Job goroutines return results, never references to the run.
package main

import (
	"context"
	"encoding/json"
	"nexusflow/internal/engine"
	"syscall/js"
	"time"
)

type result struct {
	job         engine.Job
	out, reason string
}

func main() {
	d := engine.Definition{ID: "Order", Version: 1, Timeout: 18, Tasks: []engine.Task{
		{ID: "reserve", Type: "inventory", Delay: 850, Retries: 1, Backoff: 300, Timeout: 10},
		{ID: "payment", Type: "payment", Depends: []string{"reserve"}, Delay: 1000, Timeout: 3},
		{ID: "sync", Type: "transient", Depends: []string{"reserve"}, Delay: 600, Retries: 1, Backoff: 800, Timeout: 3},
		{ID: "receipt", Type: "notify", Depends: []string{"payment", "sync"}, Delay: 500, Timeout: 3},
	}}
	now := time.Now()
	r, err := engine.New(now.UTC().Format("150405.000"), d, now)
	if err != nil {
		panic("invalid built-in demo")
	}
	// Abandon the first claim. The real engine must expire its lease.
	r.Claim("lost", now)
	results := make(chan result, 2)
	ticks := time.NewTicker(50 * time.Millisecond)
	defer ticks.Stop()
	last := 0
	busy := map[string]bool{}
	for {
		r.Refresh(time.Now())
		for _, id := range []string{"local-1", "local-2"} {
			if busy[id] {
				continue
			}
			if j := r.Claim(id, time.Now()); j != nil {
				busy[id] = true
				go func(job engine.Job) {
					out, why := job.Execute(context.Background())
					results <- result{job, out, why}
				}(*j)
			}
		}
		if len(r.Events) != last {
			data, err := json.Marshal(r)
			if err != nil {
				panic("cannot encode demo")
			}
			js.Global().Call("postMessage", string(data))
			last = len(r.Events)
		}
		if r.State != "RUNNING" {
			return
		}
		select {
		case v := <-results:
			delete(busy, v.job.Worker)
			r.Update(v.job, false, v.out, v.reason, time.Now())
		case <-ticks.C:
		}
	}
}
