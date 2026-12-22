package main

import (
	"context"
	"crypto/rand"
	"flag"
	"log/slog"
	"nexusflow/internal/engine"
	"nexusflow/internal/store"
	"nexusflow/internal/telemetry"
	"os"
	"os/signal"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

func main() {
	defer telemetry.Init("worker")()
	slots := flag.Int("slots", 4, "parallel tasks")
	poll := flag.Duration("poll", 150*time.Millisecond, "idle interval")
	flag.Parse()
	if *slots < 1 || *slots > 128 || *poll <= 0 {
		panic("invalid limits")
	}
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	db, e := store.Open(ctx, os.Getenv("DATABASE_URL"))
	if e != nil {
		panic("database unavailable")
	}
	defer db.Close()
	id := rand.Text()
	var busy atomic.Int32
	var group sync.WaitGroup
	group.Go(func() {
		for ctx.Err() == nil {
			_, e := db.Exec(ctx, "insert into workers values($1,$2,$3,now()) on conflict(id) do update set seen=now(),busy=excluded.busy", id, *slots, busy.Load())
			if e != nil {
				slog.Warn("heartbeat failed")
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
		}
	})
	for range *slots {
		group.Go(func() {
			for ctx.Err() == nil {
				j, e := db.Claim(ctx, id)
				if e != nil || j == nil {
					select {
					case <-ctx.Done():
						return
					case <-time.After(*poll):
					}
					continue
				}
				busy.Add(1)
				execute(ctx, db, *j)
				busy.Add(-1)
			}
		})
	}
	group.Wait()
}
func execute(ctx context.Context, d store.DB, j engine.Job) {
	ctx, span := telemetry.Task(ctx, j.TraceParent, j.Run, j.Task.ID, j.Attempt)
	defer span.End()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	slog.Info("claimed", "worker", j.Worker, "run", j.Run, "task", j.Task.ID, "attempt", j.Attempt)
	done := make(chan [2]string, 1)
	go func() { out, why := j.Execute(ctx); done <- [2]string{out, why} }()
	tick := time.NewTicker(engine.Lease / 3)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			ok, e := d.Update(ctx, j, true, "", "")
			if e != nil || !ok {
				return
			}
		case result := <-done:
			ok, e := d.Update(ctx, j, false, result[0], result[1])
			if result[1] != "" || e != nil || !ok {
				span.AddEvent("attempt unsuccessful")
			}
			slog.Info("result", "run", j.Run, "accepted", ok && e == nil, "error", result[1])
			return
		}
	}
}
