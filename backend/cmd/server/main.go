package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"connectrpc.com/connect"

	"information-service/gen/portal/v1/portalv1connect"
	"information-service/internal/api"
	"information-service/internal/config"
	"information-service/internal/storage"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	logger := newLogger(cfg.LogLevel)
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	store, err := storage.NewS3(ctx, storage.S3Options{
		Bucket:    cfg.S3Bucket,
		Key:       cfg.S3Key,
		Endpoint:  cfg.S3Endpoint,
		Region:    cfg.S3Region,
		PathStyle: cfg.S3PathStyle,
	})
	if err != nil {
		return err
	}

	service := api.New(api.Options{Store: store, Logger: logger})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, request *http.Request) {
		// Отсутствие объекта — штатное состояние до первого сохранения.
		if _, err := store.Head(request.Context()); err != nil && !errors.Is(err, storage.ErrNotFound) {
			logger.Warn("readiness check failed", "error", err)
			http.Error(w, "bucket unavailable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok\n"))
	})

	path, handler := portalv1connect.NewPortalServiceHandler(
		service,
		connect.WithReadMaxBytes(int(cfg.MaxBodyBytes)),
		connect.WithInterceptors(loggingInterceptor(logger)),
	)
	mux.Handle(path, handler)

	httpServer := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           api.CORS(cfg.CORSOrigins, cfg.CORSCredentials)(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}

	serveErr := make(chan error, 1)
	go func() {
		logger.Info("listening", "addr", cfg.HTTPAddr, "bucket", cfg.S3Bucket, "key", cfg.S3Key)
		serveErr <- httpServer.ListenAndServe()
	}()

	select {
	case err := <-serveErr:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		logger.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return httpServer.Shutdown(shutdownCtx)
	}

	return nil
}

func newLogger(level string) *slog.Logger {
	var parsed slog.Level
	switch level {
	case "debug":
		parsed = slog.LevelDebug
	case "warn":
		parsed = slog.LevelWarn
	case "error":
		parsed = slog.LevelError
	default:
		parsed = slog.LevelInfo
	}
	return slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: parsed}))
}

func loggingInterceptor(logger *slog.Logger) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, request connect.AnyRequest) (connect.AnyResponse, error) {
			started := time.Now()
			response, err := next(ctx, request)
			code := "ok"
			if err != nil {
				code = connect.CodeOf(err).String()
			}
			logger.Info("rpc",
				"procedure", request.Spec().Procedure,
				"code", code,
				"duration_ms", time.Since(started).Milliseconds(),
			)
			return response, err
		}
	}
}
