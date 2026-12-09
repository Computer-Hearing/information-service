package storage

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/hex"
	"sync"
)

// Memory — потокобезопасное in-memory хранилище для тестов.
type Memory struct {
	mu   sync.Mutex
	body []byte
	etag string
}

func NewMemory() *Memory {
	return &Memory{}
}

func (m *Memory) Get(_ context.Context) (*Object, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.body == nil {
		return nil, ErrNotFound
	}
	return &Object{Body: bytes.Clone(m.body), ETag: m.etag}, nil
}

func (m *Memory) Head(_ context.Context) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.body == nil {
		return "", ErrNotFound
	}
	return m.etag, nil
}

func (m *Memory) Put(_ context.Context, body []byte, _ string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.body = bytes.Clone(body)
	m.etag = etagOf(body)
	return m.etag, nil
}

func etagOf(body []byte) string {
	sum := md5.Sum(body)
	return hex.EncodeToString(sum[:])
}
