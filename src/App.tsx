import { useEffect } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CalculatorPage } from './pages/Calculator';
import { ComparePage } from './pages/Compare';
import { Dashboard } from './pages/Dashboard';
import { EntryPage } from './pages/Entry';
import { EventsPage } from './pages/Events';
import { HeatmapPage } from './pages/Heatmap';
import { ItemDetailPage } from './pages/ItemDetail';
import { ItemsPage } from './pages/Items';
import { JournalPage } from './pages/Journal';
import { ScannerPage } from './pages/Scanner';
import { SettingsPage } from './pages/Settings';
import { useStore } from './state/store';

export function App() {
  const ready = useStore((s) => s.ready);
  const loadError = useStore((s) => s.loadError);
  const init = useStore((s) => s.init);
  useEffect(() => {
    init();
  }, [init]);

  if (!ready) return <div className="flex h-full items-center justify-center text-muted">Загрузка данных…</div>;
  if (loadError)
    return (
      <div className="mx-auto max-w-lg p-6">
        <h1 className="text-lg font-semibold text-down">Не удалось открыть локальную базу данных</h1>
        <p className="mt-2 text-sm text-muted">{loadError}</p>
        <p className="mt-2 text-sm text-muted">Возможно, браузер в приватном режиме или хранилище заблокировано. Данные не были изменены.</p>
      </div>
    );

  return (
    <HashRouter>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/entry" element={<EntryPage />} />
          <Route path="/items" element={<ItemsPage />} />
          <Route path="/item/:id" element={<ItemDetailPage />} />
          <Route path="/scanner" element={<ScannerPage />} />
          <Route path="/heatmap" element={<HeatmapPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/calculator" element={<CalculatorPage />} />
          <Route path="/events" element={<EventsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Dashboard />} />
        </Routes>
      </Layout>
    </HashRouter>
  );
}
