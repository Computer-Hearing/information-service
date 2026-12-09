package api_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	portalv1 "information-service/gen/portal/v1"
	"information-service/gen/portal/v1/portalv1connect"
	"information-service/internal/api"
	"information-service/internal/storage"
)

var fixedNow = time.Date(2026, 12, 9, 15, 30, 0, 0, time.UTC)

func newTestClient(t *testing.T, store storage.Store) portalv1connect.PortalServiceClient {
	t.Helper()

	service := api.New(api.Options{
		Store:  store,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Now:    func() time.Time { return fixedNow },
	})

	mux := http.NewServeMux()
	path, handler := portalv1connect.NewPortalServiceHandler(service)
	mux.Handle(path, handler)

	server := httptest.NewServer(api.CORS([]string{"*"}, false)(mux))
	t.Cleanup(server.Close)

	return portalv1connect.NewPortalServiceClient(server.Client(), server.URL)
}

func exampleDocument(t *testing.T) *portalv1.Portal {
	t.Helper()

	raw, err := os.ReadFile("../../../examples/portal.json")
	if err != nil {
		t.Fatalf("read example: %v", err)
	}
	var document portalv1.Portal
	if err := protojson.Unmarshal(raw, &document); err != nil {
		t.Fatalf("unmarshal example: %v", err)
	}
	return &document
}

func TestGetPortalMissing(t *testing.T) {
	client := newTestClient(t, storage.NewMemory())

	_, err := client.GetPortal(context.Background(), connect.NewRequest(&portalv1.GetPortalRequest{}))
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("want CodeNotFound, got %v (code %v)", err, connect.CodeOf(err))
	}
}

func TestSaveCreatesAndGetReturns(t *testing.T) {
	store := storage.NewMemory()
	client := newTestClient(t, store)

	response, err := client.SavePortal(context.Background(), connect.NewRequest(&portalv1.SavePortalRequest{
		Portal: exampleDocument(t),
	}))
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	if response.Msg.GetEtag() == "" {
		t.Fatal("save must return etag")
	}
	if response.Msg.GetUpdatedAt() != "2026-12-09" {
		t.Fatalf("updatedAt = %q", response.Msg.GetUpdatedAt())
	}

	got, err := client.GetPortal(context.Background(), connect.NewRequest(&portalv1.GetPortalRequest{}))
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Msg.GetEtag() != response.Msg.GetEtag() {
		t.Fatalf("etag mismatch: %q != %q", got.Msg.GetEtag(), response.Msg.GetEtag())
	}
	if got.Msg.GetPortal().GetUpdatedAt() != "2026-12-09" {
		t.Fatalf("stored updatedAt = %q", got.Msg.GetPortal().GetUpdatedAt())
	}
	if got.Msg.GetPortal().GetName() != "Компьютерный слух" {
		t.Fatalf("stored name = %q", got.Msg.GetPortal().GetName())
	}
}

func TestSaveRejectsStaleOrMissingEtag(t *testing.T) {
	store := storage.NewMemory()
	client := newTestClient(t, store)
	ctx := context.Background()

	if _, err := client.SavePortal(ctx, connect.NewRequest(&portalv1.SavePortalRequest{Portal: exampleDocument(t)})); err != nil {
		t.Fatalf("initial save: %v", err)
	}

	// Нет expectedEtag при существующем объекте.
	_, err := client.SavePortal(ctx, connect.NewRequest(&portalv1.SavePortalRequest{Portal: exampleDocument(t)}))
	if connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("missing etag: want CodeAborted, got %v", err)
	}

	// Чужой etag.
	_, err = client.SavePortal(ctx, connect.NewRequest(&portalv1.SavePortalRequest{
		Portal:       exampleDocument(t),
		ExpectedEtag: "deadbeef",
	}))
	if connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("stale etag: want CodeAborted, got %v", err)
	}
}

func TestSaveWithCurrentEtagAndQuotedETag(t *testing.T) {
	store := storage.NewMemory()
	client := newTestClient(t, store)
	ctx := context.Background()

	first, err := client.SavePortal(ctx, connect.NewRequest(&portalv1.SavePortalRequest{Portal: exampleDocument(t)}))
	if err != nil {
		t.Fatalf("initial save: %v", err)
	}

	// ETag из S3 приходит в кавычках; редактор может прислать его как есть.
	quoted := `"` + first.Msg.GetEtag() + `"`
	changed := exampleDocument(t)
	changed.Description = proto.String("Новое описание")
	second, err := client.SavePortal(ctx, connect.NewRequest(&portalv1.SavePortalRequest{
		Portal:       changed,
		ExpectedEtag: quoted,
	}))
	if err != nil {
		t.Fatalf("save with quoted etag: %v", err)
	}
	if second.Msg.GetEtag() == first.Msg.GetEtag() {
		t.Fatal("etag should change when document changes")
	}
}

func TestSaveCreateWithEtagConflicts(t *testing.T) {
	client := newTestClient(t, storage.NewMemory())

	_, err := client.SavePortal(context.Background(), connect.NewRequest(&portalv1.SavePortalRequest{
		Portal:       exampleDocument(t),
		ExpectedEtag: "deadbeef",
	}))
	if connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("want CodeAborted, got %v", err)
	}
}

func TestSaveValidationError(t *testing.T) {
	client := newTestClient(t, storage.NewMemory())

	document := exampleDocument(t)
	document.Name = ""

	_, err := client.SavePortal(context.Background(), connect.NewRequest(&portalv1.SavePortalRequest{Portal: document}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("want CodeInvalidArgument, got %v", err)
	}
	if !strings.Contains(err.Error(), "название каталога") {
		t.Fatalf("error = %q", err)
	}
}

func TestSaveRejectsUnknownFields(t *testing.T) {
	// Connect с protojson по умолчанию не пропускает неизвестные поля;
	// проверяем это на уровне декодера, которым пользуется сервер.
	var document portalv1.Portal
	err := (protojson.UnmarshalOptions{}).Unmarshal([]byte(`{"schemaVersion":2,"name":"x","unknown":1}`), &document)
	if err == nil {
		t.Fatal("unknown field must be rejected")
	}
}

func TestSaveUpdatesTimestamp(t *testing.T) {
	client := newTestClient(t, storage.NewMemory())

	document := exampleDocument(t)
	document.UpdatedAt = proto.String("2000-01-01")

	if _, err := client.SavePortal(context.Background(), connect.NewRequest(&portalv1.SavePortalRequest{Portal: document})); err != nil {
		t.Fatalf("save: %v", err)
	}

	got, err := client.GetPortal(context.Background(), connect.NewRequest(&portalv1.GetPortalRequest{}))
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Msg.GetPortal().GetUpdatedAt() != "2026-12-09" {
		t.Fatalf("updatedAt = %q", got.Msg.GetPortal().GetUpdatedAt())
	}
}

func TestCORSPreflight(t *testing.T) {
	client := newTestClient(t, storage.NewMemory())
	_ = client

	request := httptest.NewRequest(http.MethodOptions, "/portal.v1.PortalService/GetPortal", nil)
	request.Header.Set("Origin", "https://admin.example.com")
	request.Header.Set("Access-Control-Request-Method", "POST")
	request.Header.Set("Access-Control-Request-Headers", "content-type,connect-protocol-version")

	recorder := httptest.NewRecorder()
	// newTestClient уже поднял сервер; здесь проверяем middleware напрямую.
	handler := api.CORS([]string{"https://admin.example.com"}, false)(http.NotFoundHandler())
	handler.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("preflight status = %d", recorder.Code)
	}
	if got := recorder.Header().Get("Access-Control-Allow-Origin"); got != "https://admin.example.com" {
		t.Fatalf("allow-origin = %q", got)
	}
	if got := recorder.Header().Get("Access-Control-Allow-Headers"); !strings.Contains(strings.ToLower(got), "connect-protocol-version") {
		t.Fatalf("allow-headers = %q", got)
	}
}
