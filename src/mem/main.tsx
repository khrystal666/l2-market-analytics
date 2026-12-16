import React from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
import { MemApp } from './MemApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemApp />
  </React.StrictMode>,
);
