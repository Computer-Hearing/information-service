package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	portalv1 "information-service/gen/portal/v1"
	"information-service/gen/portal/v1/portalv1connect"
	"information-service/internal/portal"
	"information-service/internal/storage"
)

// Server реализует portal.v1.PortalService.
type Server struct {
	store  storage.Store
	logger *slog.Logger
	now    func() time.Time
	// mu сериализует Head+Put в рамках одного процесса: защита от гонки
	// двух одновременных сохранений. При нескольких репликах окно остаётся.
	mu sync.Mutex
}

var _ portalv1connect.PortalServiceHandler = (*Server)(nil)

type Options struct {
	Store  storage.Store
	Logger *slog.Logger
	Now    func() time.Time
}

func New(opts Options) *Server {
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}
	now := opts.Now
	if now == nil {
		now = time.Now
	}
	return &Server{store: opts.Store, logger: logger, now: now}
}

func (s *Server) GetPortal(
	ctx context.Context,
	_ *connect.Request[portalv1.GetPortalRequest],
) (*connect.Response[portalv1.GetPortalResponse], error) {
	object, err := s.store.Get(ctx)
	if errors.Is(err, storage.ErrNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("portal.json отсутствует в бакете"))
	}
	if err != nil {
		s.logger.Error("read portal from bucket", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось прочитать portal.json из бакета"))
	}

	var document portalv1.Portal
	if err := (protojson.UnmarshalOptions{}).Unmarshal(object.Body, &document); err != nil {
		s.logger.Error("decode portal from bucket", "error", err)
		return nil, connect.NewError(
			connect.CodeInternal,
			fmt.Errorf("portal.json в бакете не соответствует схеме: %v", err),
		)
	}

	return connect.NewResponse(&portalv1.GetPortalResponse{
		Portal: &document,
		Etag:   storage.NormalizeETag(object.ETag),
	}), nil
}

func (s *Server) SavePortal(
	ctx context.Context,
	request *connect.Request[portalv1.SavePortalRequest],
) (*connect.Response[portalv1.SavePortalResponse], error) {
	document := request.Msg.GetPortal()
	if err := portal.Validate(document); err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}

	updatedAt := s.now().UTC().Format(time.DateOnly)
	document.UpdatedAt = proto.String(updatedAt)

	body, err := portal.Marshal(document)
	if err != nil {
		s.logger.Error("encode portal", "error", err)
		return nil, connect.NewError(connect.CodeInternal, errors.New("не удалось сериализовать каталог"))
	}

	expected := storage.NormalizeETag(request.Msg.GetExpectedEtag())

	s.mu.Lock()
	defer s.mu.Unlock()

	current, err := s.store.Head(ctx)
	switch {
	case errors.Is(err, storage.ErrNotFound):
		if expected != "" {
			return nil, conflict("portal.json не найден: возможно, его удалили. Перезагрузите данные.")
		}
	case err != nil:
		s.logger.Error("head portal in bucket", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось проверить portal.json в бакете"))
	default:
		if expected == "" {
			return nil, conflict("portal.json уже существует: перезагрузите данные перед сохранением.")
		}
		if expected != current {
			return nil, conflict("portal.json изменился после загрузки. Скачайте правки, перезагрузите данные и перенесите изменения.")
		}
	}

	etag, err := s.store.Put(ctx, body, "application/json; charset=utf-8")
	if err != nil {
		s.logger.Error("write portal to bucket", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось сохранить portal.json в бакет"))
	}

	s.logger.Info("portal saved", "etag", etag, "updated_at", updatedAt)
	return connect.NewResponse(&portalv1.SavePortalResponse{
		Etag:      etag,
		UpdatedAt: updatedAt,
	}), nil
}

func conflict(message string) error {
	return connect.NewError(connect.CodeAborted, errors.New(message))
}
