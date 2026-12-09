import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { createPortalApi } from './api.ts';
import styles from './styles.css?inline';

export interface MountOptions {
  /**
   * Адрес API: к нему дописывается /portal.v1.PortalService/<Метод>.
   * По умолчанию — origin страницы, в которую встроен редактор.
   */
  apiBaseUrl?: string;
}

export type Unmount = () => void;

function defaultApiBaseUrl(): string {
  const origin = window.location.origin;
  if (origin && origin !== 'null') return origin;
  return import.meta.url.replace(/\/[^/]*$/, '');
}

/**
 * Показать редактор внутри элемента `target`.
 * Возвращает функцию, которая убирает редактор и освобождает ресурсы.
 */
export function mount(target: HTMLElement, options: MountOptions = {}): Unmount {
  const shadow = target.shadowRoot ?? target.attachShadow({ mode: 'open' });
  shadow.replaceChildren();

  const style = document.createElement('style');
  style.textContent = styles;

  const container = document.createElement('div');
  shadow.append(style, container);

  const api = createPortalApi(options.apiBaseUrl ?? defaultApiBaseUrl());
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <App api={api} />
    </StrictMode>,
  );

  return () => {
    root.unmount();
    shadow.replaceChildren();
  };
}
