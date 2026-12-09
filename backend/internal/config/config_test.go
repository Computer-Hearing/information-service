package config_test

import (
	"testing"

	"information-service/internal/config"
)

func TestLoadDefaults(t *testing.T) {
	t.Setenv("S3_BUCKET", "portal")
	t.Setenv("PORT", "9000")
	t.Setenv("S3_ENDPOINT", "")
	t.Setenv("CORS_ORIGINS", "")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.HTTPAddr != ":9000" {
		t.Fatalf("addr = %q", cfg.HTTPAddr)
	}
	if cfg.S3Key != "portal.json" {
		t.Fatalf("key = %q", cfg.S3Key)
	}
	if cfg.S3PathStyle {
		t.Fatal("path style must be off without S3_ENDPOINT")
	}
	if len(cfg.CORSOrigins) != 1 || cfg.CORSOrigins[0] != "*" {
		t.Fatalf("origins = %v", cfg.CORSOrigins)
	}
}

func TestLoadMinIO(t *testing.T) {
	t.Setenv("S3_BUCKET", "portal")
	t.Setenv("S3_ENDPOINT", "http://minio:9000")
	t.Setenv("CORS_ORIGINS", "https://admin.example.com, https://portal.example.com")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if !cfg.S3PathStyle {
		t.Fatal("path style must be on when S3_ENDPOINT is set")
	}
	if len(cfg.CORSOrigins) != 2 {
		t.Fatalf("origins = %v", cfg.CORSOrigins)
	}
}

func TestLoadRequiresBucket(t *testing.T) {
	t.Setenv("S3_BUCKET", "")

	if _, err := config.Load(); err == nil {
		t.Fatal("bucket must be required")
	}
}

func TestLoadRejectsBadNumbers(t *testing.T) {
	t.Setenv("S3_BUCKET", "portal")
	t.Setenv("MAX_BODY_BYTES", "0")

	if _, err := config.Load(); err == nil {
		t.Fatal("zero MAX_BODY_BYTES must be rejected")
	}
}
