package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

const defaultMaxBodyBytes = 5 * 1024 * 1024

type Config struct {
	HTTPAddr        string
	S3Endpoint      string
	S3Region        string
	S3Bucket        string
	S3Key           string
	S3PathStyle     bool
	CORSOrigins     []string
	CORSCredentials bool
	MaxBodyBytes    int64
	LogLevel        string
}

func Load() (*Config, error) {
	maxBodyBytes := int64(defaultMaxBodyBytes)
	if raw := os.Getenv("MAX_BODY_BYTES"); raw != "" {
		value, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || value <= 0 {
			return nil, fmt.Errorf("MAX_BODY_BYTES: ожидается положительное число")
		}
		maxBodyBytes = value
	}

	credentials, err := boolEnv("CORS_ALLOW_CREDENTIALS", false)
	if err != nil {
		return nil, err
	}

	pathStyle, err := boolEnv("S3_PATH_STYLE", os.Getenv("S3_ENDPOINT") != "")
	if err != nil {
		return nil, err
	}

	bucket := strings.TrimSpace(os.Getenv("S3_BUCKET"))
	if bucket == "" {
		return nil, fmt.Errorf("S3_BUCKET не задан")
	}

	port := env("PORT", "8080")
	if !strings.HasPrefix(port, ":") {
		port = ":" + port
	}

	return &Config{
		HTTPAddr:        port,
		S3Endpoint:      strings.TrimSpace(os.Getenv("S3_ENDPOINT")),
		S3Region:        env("S3_REGION", "us-east-1"),
		S3Bucket:        bucket,
		S3Key:           env("S3_KEY", "portal.json"),
		S3PathStyle:     pathStyle,
		CORSOrigins:     splitList(env("CORS_ORIGINS", "*")),
		CORSCredentials: credentials,
		MaxBodyBytes:    maxBodyBytes,
		LogLevel:        strings.ToLower(env("LOG_LEVEL", "info")),
	}, nil
}

func env(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

func boolEnv(name string, fallback bool) (bool, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("%s: ожидается true или false", name)
	}
	return value, nil
}

func splitList(raw string) []string {
	parts := strings.Split(raw, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}
	if len(result) == 0 {
		return []string{"*"}
	}
	return result
}
