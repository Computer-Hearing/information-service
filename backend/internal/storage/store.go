package storage

import (
	"context"
	"errors"
)

// ErrNotFound — объекта в бакете нет.
var ErrNotFound = errors.New("object not found")

// Object — прочитанный объект и его ETag (без кавычек).
type Object struct {
	Body []byte
	ETag string
}

// Store — минимальный интерфейс над бакетом.
// Реализации: S3 и in-memory для тестов.
type Store interface {
	Get(ctx context.Context) (*Object, error)
	Head(ctx context.Context) (etag string, err error)
	Put(ctx context.Context, body []byte, contentType string) (etag string, err error)
}
