package main

import (
	"context"
	"encoding/json"
	"fmt"
	"gopkg.in/yaml.v3"
	"log"
	"nexusflow/internal/engine"
	"nexusflow/pkg/sdk"
	"os"
)

func main() {
	if len(os.Args) != 3 {
		log.Fatal("submit FILE | status ID | logs ID | workers list | cancel ID | retry ID")
	}
	arg := os.Args[2]
	method, path := "GET", "runs/"+arg
	var body []byte
	switch os.Args[1] {
	case "submit":
		method, path = "POST", "runs"
		raw, e := os.ReadFile(arg)
		if e != nil {
			log.Fatal(e)
		}
		var d engine.Definition
		if json.Unmarshal(raw, &d) != nil {
			if e = yaml.Unmarshal(raw, &d); e != nil {
				log.Fatal(e)
			}
		}
		body, _ = json.Marshal(d)
	case "workers":
		path = "workers"
	case "status":
	case "logs":
		path += "/history"
	case "cancel", "retry":
		method = "POST"
		path += "/" + os.Args[1]
	default:
		log.Fatal("unknown command")
	}
	url := os.Getenv("NF_URL")
	if url == "" {
		url = "http://localhost:8787"
	}
	v, e := (sdk.Client{URL: url, Token: os.Getenv("NF_TOKEN")}).Call(context.Background(), method, path, os.Getenv("NF_KEY"), body)
	if e != nil {
		log.Fatal(e)
	}
	fmt.Println(string(v))
}
