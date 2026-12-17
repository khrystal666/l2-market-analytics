import React from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
import { MemApp } from './MemApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemApp />
  </React.StrictMode>,
);

// Просим браузер не удалять сохранённые сделки при нехватке места.
navigator.storage?.persist?.().catch(() => undefined);

// Работа без интернета после добавления на экран «Домой». Только для опубликованной версии
// (https или localhost); однофайловая сборка открывается с диска, там service worker недоступен.
if (import.meta.env.PROD && import.meta.env.MODE !== 'mem' && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./mem-sw.js', { scope: './mem.html' }).catch(() => undefined);
  });
}
