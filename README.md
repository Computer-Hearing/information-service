# information-service

Каталог данных «Компьютерного слуха»: `portal.json` в публичном S3-бакете, Go-бэкенд для его чтения и записи и React-редактор, который собирается в один встраиваемый `editor.js`.

## Архитектура

```
основной фронт ──GET──────────────────────────────▶ S3 / CDN
                                                      │ portal.json
                                                      │ editor/editor.js
редактор (editor.js) ──Connect RPC──▶ backend ──S3──▶ │
                                      GetPortal      │
                                      SavePortal     │
```

- `portal.json` лежит в публичном бакете и доступен основному фронту напрямую.
- Бэкенд — единственный, кто пишет в бакет. Сервис стоит во внутренней сети за авторизацией; собственной проверки токенов у него пока нет.
- Редактор читает и сохраняет документ через `PortalService`, а не через S3. Так работают полная валидация, серверный `updatedAt` и оптимистичная блокировка по ETag.
- Схема — только `schemaVersion: 2`. Подробное описание полей: [docs/PORTAL.md](docs/PORTAL.md).

## Быстрый старт

Нужны Docker, Go 1.27+ и Node 24+.

```sh
docker compose up --build
```

Compose поднимает только бэкенд на `http://localhost:8080`. Параметры S3 передаются через переменные окружения (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) — их можно положить в `.env` рядом с `docker-compose.yml`. Шаблон с настройками Yandex Object Storage лежит в `.example.env`:

```sh
cp .example.env .env
```

Блок MinIO в compose оставлен закомментированным: раскомментируйте `minio`, `minio-init` и volume `minio-data`, если нужно локальное S3-совместимое хранилище.

Бэкенд также можно запустить напрямую:

```sh
cd backend
S3_BUCKET=portal go run ./cmd/server
```

Редактор для разработки:

```sh
cd frontend
npm install
npm run dev
```

Откройте `http://localhost:5173`. Dev-сервер проксирует `/portal.v1.PortalService` на `http://localhost:8080` (адрес меняется переменной `PORTAL_API`).

Проверить публичный JSON (замените адрес на свой S3/CDN):

```sh
curl http://localhost:9000/portal/portal.json
```

## Контракт

`contracts/portal/v1/portal.proto`, пакет `portal.v1`:

```proto
service PortalService {
  rpc GetPortal(GetPortalRequest) returns (GetPortalResponse);
  rpc SavePortal(SavePortalRequest) returns (SavePortalResponse);
}
```

- `GetPortal` возвращает `{portal, etag}`. Если объекта в бакете нет — Connect `NotFound`.
- `SavePortal` принимает `{portal, expected_etag}`. `expected_etag` — ETag, полученный при чтении.
  - пустая строка создаёт объект, только если его ещё нет;
  - несовпадение с текущим ETag — Connect `Aborted` (аналог HTTP 409), документ не записывается;
  - успех — `{etag, updated_at}`.
- `updatedAt` выставляет сервер: текущая дата UTC в формате `YYYY-MM-DD`.
- Неизвестные поля при разборе запроса отклоняются.
- JSON в S3 сериализуется детерминированно: unset-поля с presence становятся `null`, пустые массивы — `[]`, пустые map — `{}`.
- Размер тела запроса ограничен `MAX_BODY_BYTES` (по умолчанию 5 MiB).

Редактор общается с бэкендом по Connect с бинарным protobuf. Для браузера настроен CORS: `connectrpc.com/cors` задаёт нужные заголовки протокола.

## Бэкенд

```sh
cd backend
go run ./cmd/server
go test ./...
```

Переменные окружения:

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `PORT` | `8080` | HTTP-порт |
| `S3_BUCKET` | — | бакет, обязательна |
| `S3_KEY` | `portal.json` | ключ объекта |
| `S3_ENDPOINT` | — | пусто для AWS, `https://storage.yandexcloud.net` для Yandex Object Storage, `http://minio:9000` для MinIO |
| `S3_REGION` | `us-east-1` | регион |
| `S3_PATH_STYLE` | `true`, если задан `S3_ENDPOINT` | path-style адресация |
| `CORS_ORIGINS` | `*` | список origin через запятую |
| `CORS_ALLOW_CREDENTIALS` | `false` | разрешить credentials |
| `MAX_BODY_BYTES` | `5242880` | лимит запроса |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

Доступ к S3 — через стандартную цепочку AWS SDK (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, IAM-роль и т.д.).

Служебные endpoint'ы: `GET /healthz` и `GET /readyz` (проверяет доступность бакета; отсутствие объекта — штатное состояние).

### S3

Ожидаемая раскладка:

```
s3://<bucket>/
  portal.json
  editor/editor.js
```

- Включите bucket versioning: история `portal.json` хранится в версиях S3, приложение свои бэкапы не делает.
- `portal.json` и `editor/*` должны читаться публично (или через CDN). Публичная политика — только `s3:GetObject` для этих ключей; список бакета не нужен.
- Запись — только у бэкенда. Бэкенд кладёт `portal.json` с `Cache-Control: public, max-age=60`; GitHub Actions — `editor.js` с коротким кэшем.
- Если основной фронт скачивает `portal.json` из S3 через `fetch`, а `editor.js` — как ES-модуль, на бакете нужен CORS для обоих, например:

```json
[
  {
    "AllowedOrigins": ["https://portal.example.com"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

## Валидация

Проверки портированы из прежнего редактора и выполняются на бэкенде перед записью:

- `schemaVersion == 2`, непустые `name` каталога;
- `id` и `name` у подпроектов, датасетов, вариантов и моделей;
- уникальность ID в пределах категории во всём документе;
- неотрицательные числа, целые значения для `clipCount`, `sampleRateHz`, `channels`, `parameterCount`, `melBins`, `frames`, `nFft`, `hopLength`;
- `split` в `[0, 1]`, сумма долей равна 1 с допуском `1e-6`;
- HTTP(S) или относительные URL;
- существование датасета и принадлежность варианта выбранному датасету;
- `split` оценки — `train`, `validation` или `test`;
- непустые конечные метрики; `accuracy`, `macroF1`, `microF1`, `precision`, `recall`, `f1`, `rocAuc` — в `[0, 1]`.

## Редактор

```sh
cd frontend
npm run build   # dist/editor.js
```

`editor.js` — ES-модуль, внутри React и стили. Интерфейс рисуется в Shadow DOM, поэтому стили основного сайта и редактора не пересекаются.

Подключение:

```html
<div id="portal-editor"></div>
<script type="module">
  const { mount } = await import('https://cdn.example.com/editor/editor.js');
  const unmount = mount(document.getElementById('portal-editor'), {
    apiBaseUrl: 'https://portal-api.example.com',
  });

  window.addEventListener('pagehide', () => unmount(), { once: true });
</script>
```

`apiBaseUrl` — адрес бэкенда, к нему дописывается `/portal.v1.PortalService/<Метод>`. Если редактор и API на одном origin, параметр можно не передавать. Origin редактора должен быть указан в `CORS_ORIGINS` бэкенда.

## CI и деплой

- `.github/workflows/backend.yml` — `go vet`, тесты и сборка.
- `.github/workflows/frontend.yml` — `npm ci`, `tsc --noEmit` и сборка `editor.js`.
- `.github/workflows/contracts.yml` — `buf lint`, генерация Go/TypeScript и проверка, что сгенерированный код закоммичен.
- `.github/workflows/deploy-editor.yml` — при изменениях во `frontend/` собирает `editor.js` и загружает его в `s3://<bucket>/editor/editor.js` с `Content-Type: application/javascript` и коротким кэшем.

Для деплоя редактора в Yandex Object Storage задайте в GitHub:

- variable `PORTAL_BUCKET` — имя бакета;
- variable `YC_S3_ENDPOINT` — endpoint, по умолчанию `https://storage.yandexcloud.net`;
- variable `YC_S3_REGION` — регион, по умолчанию `ru-central1`;
- secrets `YC_STORAGE_ACCESS_KEY_ID` и `YC_STORAGE_SECRET_ACCESS_KEY` — статический ключ сервисного аккаунта.

Сервисному аккаунту достаточно роли `storage.uploader` на бакет или папку.

Бэкенд собирается из `backend/Dockerfile` и разворачивается отдельно; в репозитории нет привязки к конкретной платформе.

## Разработка

Генерация кода из proto:

```sh
cd contracts
buf lint
buf generate
buf generate --template buf.gen.js.yaml
```

Проверки:

```sh
cd backend && go test ./...
cd frontend && npm run typecheck && npm run build
```

Структура:

```
backend/            Go-сервис, S3, валидация, Connect
contracts/          portal.proto и конфигурация buf
docs/PORTAL.md      описание схемы portal.json
examples/portal.json эталонный документ schema v2
frontend/           React-редактор и сборка editor.js
```
