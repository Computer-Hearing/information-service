.PHONY: generate generate-js lint clean install-tools

# Генерация Go-кода: backend/gen
generate:
	buf generate

# Генерация TypeScript: frontend/src/gen
generate-js:
	buf generate --template buf.gen.js.yaml

generate-all: generate generate-js

lint:
	buf lint

clean:
	rm -rf ../backend/gen ../frontend/src/gen

install-tools:
	go install google.golang.org/protobuf/cmd/protoc-gen-go@latest
	go install connectrpc.com/connect/cmd/protoc-gen-connect-go@latest
	npm install -g @bufbuild/buf @bufbuild/protoc-gen-es
