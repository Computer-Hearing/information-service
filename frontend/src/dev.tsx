import { mount } from './index.tsx';

const target = document.getElementById('portal-editor');
if (!target) throw new Error('#portal-editor element not found');

mount(target, { apiBaseUrl: window.location.origin });
