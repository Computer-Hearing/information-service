import { Code, ConnectError, createClient } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { fromJson, toJson } from '@bufbuild/protobuf';
import { PortalSchema, PortalService } from './gen/portal/v1/portal_pb.ts';
import { portalFromJson, portalToJson, type PortalDoc } from './types.ts';

export interface LoadedPortal {
  portal: PortalDoc;
  etag: string;
}

export interface SavedPortal {
  etag: string;
  updatedAt: string;
}

export interface PortalApi {
  load(): Promise<LoadedPortal>;
  save(portal: PortalDoc, expectedEtag: string): Promise<SavedPortal>;
}

export function errorText(error: unknown): string {
  if (error instanceof ConnectError) {
    return error.rawMessage || Code[error.code] || 'Ошибка запроса';
  }
  if (error instanceof Error) return error.message;
  return 'Неизвестная ошибка';
}

/**
 * Клиент PortalService.
 * @param baseUrl адрес, к которому дописывается /portal.v1.PortalService/<Метод>.
 */
export function createPortalApi(baseUrl: string): PortalApi {
  const transport = createConnectTransport({
    baseUrl: baseUrl || '/',
    useBinaryFormat: true,
  });
  const client = createClient(PortalService, transport);

  return {
    async load() {
      const response = await client.getPortal({});
      if (!response.portal) {
        throw new Error('Сервер вернул пустой каталог');
      }
      return {
        portal: portalFromJson(toJson(PortalSchema, response.portal)),
        etag: response.etag,
      };
    },

    async save(portal, expectedEtag) {
      const message = fromJson(PortalSchema, portalToJson(portal));
      const response = await client.savePortal({ portal: message, expectedEtag });
      return { etag: response.etag, updatedAt: response.updatedAt };
    },
  };
}
