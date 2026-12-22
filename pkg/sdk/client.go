package sdk

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"time"
)

type Client struct{ URL, Token string }

func (c Client) Call(ctx context.Context, method, path, key string, body []byte) ([]byte, error) {
	r, e := http.NewRequestWithContext(ctx, method, c.URL+"/v1/"+path, bytes.NewReader(body))
	if e != nil {
		return nil, e
	}
	r.Header.Set("Authorization", "Bearer "+c.Token)
	r.Header.Set("Idempotency-Key", key)
	r.Header.Set("Content-Type", "application/json")
	res, e := (&http.Client{Timeout: 15 * time.Second}).Do(r)
	if e != nil {
		return nil, e
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("%s request %s", res.Status, res.Header.Get("X-Request-ID"))
	}
	return io.ReadAll(res.Body)
}
