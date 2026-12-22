package store

import (
	"context"
	"crypto/rand"
	_ "embed"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/url"
	"nexusflow/internal/engine"
	"nexusflow/internal/telemetry"
	"os"
	"reflect"
	"time"
)

//go:embed schema.sql
var schema string

type DB struct{ *pgxpool.Pool }

func Open(c context.Context, url string) (DB, error) {
	if os.Getenv("REQUIRE_DB_TLS") == "true" {
		var err error
		url, err = tlsURL(url)
		if err != nil {
			return DB{}, err
		}
	}
	p, e := pgxpool.New(c, url)
	if e != nil {
		return DB{}, e
	}
	_, e = p.Exec(c, "select pg_advisory_xact_lock(89374);"+schema)
	if e != nil {
		p.Close()
	}
	return DB{p}, e
}
func tlsURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || (u.Scheme != "postgres" && u.Scheme != "postgresql") {
		return "", errors.New("invalid database URL")
	}
	q := u.Query()
	if mode := q.Get("sslmode"); mode != "verify-full" && mode != "verify-ca" {
		q.Set("sslmode", "require")
	}
	u.RawQuery = q.Encode()
	return u.String(), nil
}

var Conflict = errors.New("key reused with different definition")

func (d DB) Submit(c context.Context, tenant, key string, def engine.Definition) (*engine.Run, error) {
	var n time.Time
	if e := d.QueryRow(c, "select clock_timestamp()").Scan(&n); e != nil {
		return nil, e
	}
	r, e := engine.New(rand.Text(), def, n)
	if e != nil {
		return nil, e
	}
	r.TraceParent = telemetry.Parent(c)
	if key == "" {
		key = r.ID
	}
	var got engine.Run
	e = d.QueryRow(c, `insert into runs(id,tenant,idem,body,priority,due) values($1,$2,$3,$4,$5,$6)
on conflict(tenant,idem) do update set idem=excluded.idem returning body`, r.ID, tenant, key, r, r.Best().Priority, n).Scan(&got)
	if e == nil && !reflect.DeepEqual(got.Definition, def) {
		return nil, Conflict
	}
	return &got, e
}
func (d DB) Get(c context.Context, tenant, id string) (engine.Run, error) {
	var r engine.Run
	e := d.QueryRow(c, "select body from runs where tenant=$1 and id=$2", tenant, id).Scan(&r)
	return r, e
}
func (d DB) change(c context.Context, id, tenant string, f func(*engine.Run, time.Time)) error {
	return pgx.BeginFunc(c, d.Pool, func(tx pgx.Tx) error {
		var row pgx.Row
		if id == "" {
			row = tx.QueryRow(c, "select body from runs where due<=now() order by priority desc,created limit 1 for update skip locked")
		} else {
			row = tx.QueryRow(c, "select body from runs where id=$1 and ($2='' or tenant=$2) for update", id, tenant)
		}
		var r engine.Run
		if e := row.Scan(&r); e != nil {
			return e
		}
		var now time.Time
		if e := tx.QueryRow(c, "select clock_timestamp()").Scan(&now); e != nil {
			return e
		}
		f(&r, now)
		var due *time.Time
		priority := int64(-1 << 63)
		if r.State == "RUNNING" {
			next := now.Add(time.Second)
			if t := r.Best(); t != nil {
				priority = int64(t.Priority)
				next = now
			}
			for _, s := range r.Slots {
				if (s.State == "RETRY_WAIT" || s.State == "RUNNING") && s.Until.Before(next) {
					next = s.Until
				}
			}
			due = &next
		}
		_, e := tx.Exec(c, "update runs set body=$2,priority=$3,due=$4 where id=$1", r.ID, &r, priority, due)
		return e
	})
}
func (d DB) Claim(c context.Context, w string) (j *engine.Job, e error) {
	e = d.change(c, "", "", func(r *engine.Run, n time.Time) { j = r.Claim(w, n) })
	if errors.Is(e, pgx.ErrNoRows) {
		e = nil
	}
	return
}
func (d DB) Update(c context.Context, j engine.Job, renew bool, out, why string) (ok bool, e error) {
	e = d.change(c, j.Run, "", func(r *engine.Run, n time.Time) { ok = r.Update(j, renew, out, why, n) })
	return
}
func (d DB) Cancel(c context.Context, tenant, id string) error {
	changed := false
	err := d.change(c, id, tenant, func(r *engine.Run, n time.Time) { changed = r.State == "RUNNING"; r.Stop("CANCELLED", "operator", n) })
	if err == nil && !changed {
		return Conflict
	}
	return err
}
