package storage_test

import (
	"context"
	"errors"
	"testing"

	"information-service/internal/storage"
)

func TestNormalizeETag(t *testing.T) {
	cases := map[string]string{
		`"abc"`:   "abc",
		`W/"abc"`: "abc",
		"  abc  ": "abc",
		`""`:      "",
		`"a"b"`:   "a\"b",
	}
	for input, want := range cases {
		if got := storage.NormalizeETag(input); got != want {
			t.Fatalf("NormalizeETag(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestMemoryStore(t *testing.T) {
	ctx := context.Background()
	store := storage.NewMemory()

	if _, err := store.Get(ctx); !errors.Is(err, storage.ErrNotFound) {
		t.Fatalf("get missing: %v", err)
	}
	if _, err := store.Head(ctx); !errors.Is(err, storage.ErrNotFound) {
		t.Fatalf("head missing: %v", err)
	}

	first, err := store.Put(ctx, []byte(`{"a":1}`), "application/json")
	if err != nil {
		t.Fatalf("put: %v", err)
	}
	head, err := store.Head(ctx)
	if err != nil || head != first {
		t.Fatalf("head = %q, %v", head, err)
	}

	object, err := store.Get(ctx)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if string(object.Body) != `{"a":1}` || object.ETag != first {
		t.Fatalf("object = %+v", object)
	}

	second, err := store.Put(ctx, []byte(`{"a":2}`), "application/json")
	if err != nil {
		t.Fatalf("second put: %v", err)
	}
	if second == first {
		t.Fatal("etag must change with content")
	}
}
