.PHONY: generate generate-js test build dev

generate:
	$(MAKE) -C contracts generate-all

test:
	cd backend && go test ./...
	cd frontend && npm run typecheck

build:
	cd backend && go build ./...
	cd frontend && npm run build

dev:
	docker compose up --build
