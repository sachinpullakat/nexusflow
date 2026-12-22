package store

import (
	"context"
	"os"
	"testing"
)

// Temp tables shadow production tables only on this transaction's connection.
func TestClaimPlan(t *testing.T) {
	if os.Getenv("NF_EXPLAIN") != "1" || os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("set NF_EXPLAIN=1 and TEST_DATABASE_URL for planner experiment")
	}
	c := context.Background()
	db, e := Open(c, os.Getenv("TEST_DATABASE_URL"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	tx, e := db.Begin(c)
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback(c)
	for _, statement := range []string{
		"create temp table runs (like public.runs including defaults) on commit drop",
		"insert into runs select i::text,'bench',i::text,'{}',i%9,case when i%100=0 then now() end,now() from generate_series(1,50000)i",
		"analyze runs",
	} {
		if _, e = tx.Exec(c, statement); e != nil {
			t.Fatal(e)
		}
	}
	for _, indexed := range []bool{false, true} {
		if indexed {
			if _, e = tx.Exec(c, "create index queue on runs(priority desc,created) where due is not null"); e != nil {
				t.Fatal(e)
			}
		}
		rows, e := tx.Query(c, "explain (analyze,buffers) select body from runs where due<=now() order by priority desc,created limit 1 for update skip locked")
		if e != nil {
			t.Fatal(e)
		}
		for rows.Next() {
			var line string
			if e = rows.Scan(&line); e != nil {
				t.Fatal(e)
			}
			t.Log(line)
		}
		if rows.Err() != nil {
			t.Fatal(rows.Err())
		}
	}
}
