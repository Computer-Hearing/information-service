package api

import (
	"net/http"
	"strings"

	connectcors "connectrpc.com/cors"
)

// CORS настраивает браузерный доступ к Connect-сервису.
// Редактор живёт на другом origin (основной админ-фронт), поэтому preflight
// обязателен. Заголовки Connect берём из connectrpc.com/cors.
func CORS(origins []string, credentials bool) func(http.Handler) http.Handler {
	if len(origins) == 0 {
		origins = []string{"*"}
	}
	wildcard := false
	allowed := make(map[string]struct{}, len(origins))
	for _, origin := range origins {
		if origin == "*" {
			wildcard = true
			continue
		}
		allowed[strings.TrimSpace(origin)] = struct{}{}
	}

	allowOrigin := func(origin string) bool {
		if wildcard {
			return true
		}
		_, ok := allowed[origin]
		return ok
	}

	methods := strings.Join(connectcors.AllowedMethods(), ", ")
	headers := strings.Join(connectcors.AllowedHeaders(), ", ")
	exposed := strings.Join(connectcors.ExposedHeaders(), ", ")

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			origin := request.Header.Get("Origin")
			preflight := request.Method == http.MethodOptions

			if origin != "" && allowOrigin(origin) {
				// При credentials нельзя отдавать "*": браузер требует
				// конкретный origin в Access-Control-Allow-Origin.
				if wildcard && !credentials {
					w.Header().Set("Access-Control-Allow-Origin", "*")
				} else {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					w.Header().Add("Vary", "Origin")
				}
				if credentials {
					w.Header().Set("Access-Control-Allow-Credentials", "true")
				}
				if preflight {
					w.Header().Set("Access-Control-Allow-Methods", methods)
					w.Header().Set("Access-Control-Allow-Headers", headers)
					w.Header().Set("Access-Control-Expose-Headers", exposed)
					w.Header().Set("Access-Control-Max-Age", "7200")
					w.WriteHeader(http.StatusNoContent)
					return
				}
			} else if preflight {
				// Preflight с чужого origin: без CORS-заголовков браузер
				// заблокирует запрос.
				w.WriteHeader(http.StatusForbidden)
				return
			}

			next.ServeHTTP(w, request)
		})
	}
}
