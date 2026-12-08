package portal_test

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"testing"

	"google.golang.org/protobuf/encoding/protojson"

	portalv1 "information-service/gen/portal/v1"
	"information-service/internal/portal"
)

// Пример из examples/portal.json — эталон того, что читает основной фронт.
// Бэкенд хранит в S3 ровно protojson-представление, поэтому преобразование
// JSON -> proto -> JSON обязано сохранять семантику (null, числа, строки).
func TestPortalRoundTrip(t *testing.T) {
	raw, err := os.ReadFile("../../../examples/portal.json")
	if err != nil {
		t.Fatalf("read example: %v", err)
	}

	var doc portalv1.Portal
	if err := (protojson.UnmarshalOptions{}).Unmarshal(raw, &doc); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}

	out, err := portal.Marshal(&doc)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}

	var want, got any
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatalf("parse original: %v", err)
	}
	if err := json.Unmarshal(out, &got); err != nil {
		t.Fatalf("parse generated: %v", err)
	}

	if !reflect.DeepEqual(want, got) {
		var diffs []string
		collectDiffs("$", want, got, &diffs)
		if len(diffs) > 20 {
			diffs = diffs[:20]
		}
		t.Fatalf("round-trip changed document:\n%s\n\n--- generated ---\n%s",
			join(diffs), truncate(string(out), 4000))
	}
}

func collectDiffs(path string, want, got any, diffs *[]string) {
	if len(*diffs) >= 50 {
		return
	}
	switch wantValue := want.(type) {
	case map[string]any:
		gotValue, ok := got.(map[string]any)
		if !ok {
			*diffs = append(*diffs, fmt.Sprintf("%s: want object, got %T", path, got))
			return
		}
		keys := make(map[string]bool, len(wantValue)+len(gotValue))
		for key := range wantValue {
			keys[key] = true
		}
		for key := range gotValue {
			keys[key] = true
		}
		for key := range keys {
			next := path + "." + key
			w, wok := wantValue[key]
			g, gok := gotValue[key]
			switch {
			case !wok:
				*diffs = append(*diffs, fmt.Sprintf("%s: unexpected key %v", next, g))
			case !gok:
				*diffs = append(*diffs, fmt.Sprintf("%s: missing key (want %v)", next, w))
			default:
				collectDiffs(next, w, g, diffs)
			}
		}
	case []any:
		gotValue, ok := got.([]any)
		if !ok {
			*diffs = append(*diffs, fmt.Sprintf("%s: want array, got %T", path, got))
			return
		}
		if len(wantValue) != len(gotValue) {
			*diffs = append(*diffs, fmt.Sprintf("%s: length %d != %d", path, len(wantValue), len(gotValue)))
		}
		for i := range min(len(wantValue), len(gotValue)) {
			collectDiffs(fmt.Sprintf("%s[%d]", path, i), wantValue[i], gotValue[i], diffs)
		}
	default:
		if !reflect.DeepEqual(want, got) {
			*diffs = append(*diffs, fmt.Sprintf("%s: want %v (%T), got %v (%T)", path, want, want, got, got))
		}
	}
}

func join(items []string) string {
	result := ""
	for _, item := range items {
		result += item + "\n"
	}
	return result
}

func truncate(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit] + "\n…"
}
