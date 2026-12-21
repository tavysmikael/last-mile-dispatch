import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Papa from 'papaparse';
import { createApi, fields, json, statuses, type Candidate, type Label, type Plan, type Point, type Route } from '@dispatch/contracts';
import { RouteMap } from './Map';
import './style.css';

const base = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const sections = ['Visão geral', 'Planejamento', 'Importar CSV'] as const;
type Section = typeof sections[number];
type CsvRow = { label: Label; row: number; error?: string };

function App() {
  const [token, setToken] = useState(import.meta.env.VITE_DEMO === '1' ? 'demo-curitiba' : '');
  return token ? <Dashboard token={token} logout={() => setToken('')} /> : (
    <main className="login">
      <Brand />
      <h1>Acesse sua operação</h1>
      <form onSubmit={event => {
        event.preventDefault();
        setToken(String(new FormData(event.currentTarget).get('token')).trim());
      }}>
        <label>Chave da conta<input required name="token" type="password" autoComplete="current-password" /></label>
        <button>Entrar</button>
      </form>
    </main>
  );
}

function Brand() {
  return <div className="brand"><span className="brand-mark">↗</span><span>Last Mile <b>Dispatch</b></span></div>;
}

function Dashboard({ token, logout }: { token: string; logout: () => void }) {
  const [route, setRoute] = useState<Route>();
  const [section, setSection] = useState<Section>('Visão geral');
  const [message, setMessage] = useState('');
  const [connected, setConnected] = useState(false);
  const [plan, setPlan] = useState<Plan>();
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [departure, setDeparture] = useState('08:00');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [draft, setDraft] = useState<Label>();
  const [pin, setPin] = useState<Point>();
  const [choices, setChoices] = useState<Candidate[]>([]);
  const [choice, setChoice] = useState<string>();
  const [proofUrl, setProofUrl] = useState<string>();
  useEffect(() => () => { if (proofUrl) URL.revokeObjectURL(proofUrl); }, [proofUrl]);
  const choosePin = useCallback((point: Point) => { setPin(point); setChoice(undefined); }, []);
  const request = useCallback(createApi(base, token), [token]);
  const refresh = useCallback(async () => {
    try {
      const incoming = await request<Route>('/route');
      setRoute(current => current && current.revision > incoming.revision ? current : incoming);
      setConnected(true);
    } catch { setConnected(false); }
  }, [request]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const parcels = route?.stops.flatMap(stop => stop.parcels) ?? [];
  const delivered = parcels.filter(parcel => parcel.status === 'delivered').length;
  const attempts = parcels.filter(parcel => parcel.status === 'attempted').length;
  const percentage = parcels.length ? Math.round(delivered / parcels.length * 100) : 0;

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  }

  async function order(ids: string[], revision: number) {
    setRoute(await request<Route>('/route/order', json({ revision, order: ids }, 'PUT')));
    setPlan(undefined);
    setMessage('Ordem da rota atualizada.');
  }

  function readCsv(file: File) {
    Papa.parse<Record<string, string>>(file, {
      header: true, skipEmptyLines: 'greedy', transformHeader: header => header.trim().toLowerCase(),
      complete: result => {
        const seen = new Set<string>();
        const preview = result.data.map((value, index) => {
          const label = {
            tracking: (value.rastreio ?? '').trim().toUpperCase(), recipient: value.destinatario ?? '',
            street: value.logradouro ?? '', number: value.numero ?? '', city: value.cidade ?? '',
            district: value.bairro ?? '', postalCode: value.cep ?? '', extra: value.complemento ?? '',
          };
          const malformed = result.errors.some(error => error.row === index);
          const error = malformed ? 'Colunas inconsistentes' : !label.tracking ? 'Rastreio ausente' :
            seen.has(label.tracking) ? 'Rastreio duplicado no CSV' : undefined;
          seen.add(label.tracking);
          return { label, row: index + 2, error };
        });
        setRows(preview);
        setMessage(preview.length ? '' : 'Arquivo sem linhas de dados.');
      },
      error: () => setMessage('Não foi possível ler o CSV.'),
    });
  }

  return <div className="shell">
    <aside>
      <Brand />
      <nav aria-label="Operação">{sections.map((item, index) =>
        <button key={item} className={section === item ? 'active' : ''} aria-current={section === item ? 'page' : undefined}
          onClick={() => { setSection(item); setMessage(''); }}><span aria-hidden>{['◫', '↗', '⇥'][index]}</span>{item}</button>)}</nav>
      <button className="logout" onClick={logout}>Sair da conta</button>
    </aside>
    <main>
      <header className="top"><span>Operação / {section}</span><span className={'connection ' + (connected ? 'online' : '')}>{connected ? 'API conectada' : 'API indisponível'}</span></header>
      <div className="content">
        <div className="heading"><div><h1>{section === 'Visão geral' ? 'Operação de entregas' : section}</h1>
          {route && <p>Agenda · {new Date(route.date + 'T12:00:00').toLocaleDateString('pt-BR', { dateStyle: 'long' })}</p>}</div>
          <button className="secondary" onClick={refresh}>Atualizar painel</button>
        </div>
        {message && <p role="status" className="notice">{message}</p>}
        {!route && <p>Não foi possível carregar a rota. Verifique a API e a chave da conta.</p>}
        {section === 'Visão geral' && route && <>
          <div className="metrics">
            <article><span>Paradas da rota</span><strong>{route.stops.length}</strong><small>{parcels.length} pacotes associados</small></article>
            <article><span>Entregas confirmadas</span><strong>{delivered}<small> / {parcels.length}</small></strong><progress value={percentage} max={100} aria-label="Progresso de entregas" /></article>
            <article><span>Pacotes pendentes</span><strong>{parcels.length - delivered - attempts}</strong><small>{parcels.filter(parcel => parcel.loaded).length} conferidos no carregamento</small></article>
            <article><span>Ocorrências</span><strong>{attempts + route.conflicts.length}</strong><small>{attempts} tentativas · {route.conflicts.length} conflitos</small></article>
          </div>
          <div className="overview">
            <section className="card"><h2>Paradas e pacotes</h2><StopList route={route} onProof={id => perform(async () => {
              const response = await fetch(base + '/proofs/' + id, { headers: { Authorization: 'Bearer ' + token } });
              if (!response.ok) throw new Error('Comprovante indisponível.');
              setProofUrl(URL.createObjectURL(await response.blob()));
            })} /></section>
            <section className="card"><h2>Mapa da operação</h2><RouteMap stops={route.stops} />
              <p className="map-note">{import.meta.env.VITE_MAP_STYLE_URL ? 'Base configurada pelo operador.' : 'Recorte de Curitiba, PR · paradas fictícias'}</p></section>
          </div>
          {route.drafts.length > 0 && <section className="card drafts"><h2>Rascunhos a confirmar</h2>
            <ul>{route.drafts.map(item => <li key={item.tracking}><button className="secondary" onClick={() => {
              setDraft(item); setPin(undefined); setChoices([]); setChoice(undefined);
            }}>Revisar {item.tracking}</button> · {item.street || 'Sem logradouro'}</li>)}</ul>
            {draft && <form className="draft-form" onSubmit={event => {
              event.preventDefault();
              void perform(async () => {
                await request('/parcels', json({ label: draft, point: pin, candidateId: choice }));
                setDraft(undefined); setMessage('Endereço confirmado.'); await refresh();
              });
            }}>
              <h3>Confirmar endereço de {draft.tracking}</h3>
              <div className="planning">{Object.entries(fields).filter(([field]) => field !== 'tracking').map(([field, label]) =>
                <label key={field}>{label}<input value={draft[field as keyof Label]} onChange={event => {
                  setDraft({ ...draft, [field]: event.target.value }); setChoices([]); setChoice(undefined); setPin(undefined);
                }} /></label>)}</div>
              <button type="button" className="secondary" disabled={busy} onClick={() => perform(async () => {
                const matches = await request<Candidate[]>('/geocode?' + new URLSearchParams({
                  street: draft.street, city: draft.city, number: draft.number, postalCode: draft.postalCode,
                }));
                setChoices(matches); setChoice(undefined); setPin(undefined);
                if (!matches.length) setMessage('Sem resultados. Posicione o pino no mapa.');
              })}>Buscar endereço</button>
              {choices.map(item => <button key={item.id} type="button" className="secondary" aria-pressed={choice === item.id}
                onClick={() => { setPin(undefined); setChoice(item.id); }}>{item.label}{choice === item.id ? ' ✓' : ''}</button>)}
              <p>Ou posicione o pino no mapa antes de confirmar.</p>
              <RouteMap stops={route.stops} onPoint={choosePin} selected={pin ?? choices.find(item => item.id === choice)?.point} />
              {pin && <p>Pino: {pin[1].toFixed(5)}, {pin[0].toFixed(5)}</p>}
              <button disabled={busy || (!pin && !choice)}>Confirmar endereço</button>
            </form>}
          </section>}
        </>}
        {section === 'Planejamento' && route && <section className="card">
          <h2>Sequência de entregas</h2>
          <div className="planning">
            <label>Saída<input type="time" value={departure} onChange={event => setDeparture(event.target.value)} /></label>
            <label>Origem (lon, lat)<input placeholder="Depósito demonstrativo" value={origin} onChange={event => setOrigin(event.target.value)} /></label>
            <label>Destino (lon, lat)<input placeholder="Retorno à origem" value={destination} onChange={event => setDestination(event.target.value)} /></label>
          </div>
          <button disabled={busy || !departure} onClick={() => perform(async () => {
            function point(value: string) {
              if (!value.trim()) return undefined;
              const parts = value.split(',').map(item => item.trim());
              if (parts.length !== 2 || parts.some(item => !item || !Number.isFinite(Number(item)))) {
                throw new Error('Use longitude, latitude em graus decimais.');
              }
              return parts.map(Number);
            }
            const [hours, minutes] = departure.split(':').map(Number);
            const proposal = await request<Plan>('/route/plan', json({
              origin: point(origin), destination: point(destination), departure: hours * 60 + minutes,
            }));
            setPlan(proposal);
          })}>Calcular sugestão</button>
          {plan && <div className="proposal">
            <h3>Comparação na mesma matriz</h3>
            <p>Original: {plan.original.minutes} min · {plan.original.kilometers} km</p>
            <p>Sugerida: {plan.suggested.minutes} min · {plan.suggested.kilometers} km</p>
            <p>Economia estimada: {Math.round((plan.original.minutes - plan.suggested.minutes) * 100) / 100} min de deslocamento</p>
            <p>{plan.source}. Considera janelas, duração, paradas fixas e concluídas.</p>
            {!!plan.suggested.violations.length && <p>Janelas não atendidas: {plan.suggested.violations.map(id => route.stops.find(stop => stop.id === id)?.address ?? id).join('; ')}</p>}
            <button disabled={busy || route.revision !== plan.revision} onClick={() => perform(() => order(plan.order, plan.revision))}>Aplicar sugestão</button>
          </div>}
          <StopList route={route} onMove={busy ? undefined : (index, previous) => perform(async () => {
            const ids = route.stops.map(stop => stop.id);
            [ids[previous], ids[index]] = [ids[index], ids[previous]];
            await order(ids, route.revision);
          })} onSettings={busy ? undefined : (id, settings) => perform(async () => {
            setRoute(await request<Route>('/route/stops/' + id, json({ revision: route.revision, ...settings }, 'PUT')));
            setPlan(undefined);
            setMessage('Restrições atualizadas.');
          })} />
        </section>}
        {section === 'Importar CSV' && <section className="card">
          <h2>Prévia da importação</h2>
          <p>Inclua a coluna <code>rastreio</code>. Linhas válidas serão salvas como rascunhos para confirmação de endereço.</p>
          <label>Arquivo CSV<input disabled={busy} type="file" accept=".csv,text/csv" onChange={event => {
            const file = event.target.files?.[0]; if (file) readCsv(file);
          }} /></label>
          {rows.length > 0 && <>
            <ul>{rows.map(row => <li key={row.row}>Linha {row.row} · {row.label.tracking || 'Sem código'} · {row.error || 'Pronta'}</li>)}</ul>
            <button disabled={busy || rows.every(row => row.error)} onClick={() => perform(async () => {
              let count = 0;
              const results: CsvRow[] = [];
              for (const row of rows) {
                if (row.error) { results.push(row); continue; }
                try {
                  await request('/parcels', json({ label: row.label }));
                  results.push({ ...row, error: 'Salva como rascunho' });
                  count++;
                } catch (error) { results.push({ ...row, error: error instanceof Error ? error.message : 'Erro ao salvar' }); }
              }
              setRows(results);
              setMessage(count + ' linhas salvas.');
              await refresh();
            })}>Importar linhas válidas</button>
          </>}
        </section>}
      </div>
      {proofUrl && <div className="proof" role="dialog" aria-label="Comprovante de entrega">
        <button onClick={() => setProofUrl(undefined)}>Fechar comprovante</button>
        <img src={proofUrl} alt="Comprovante recebido do motorista" />
      </div>}
    </main>
  </div>;
}

type Settings = { fixed: boolean; service: number; window: [number, number] | null };
const formatTime = (value: number) => Math.floor(value / 60).toString().padStart(2, '0') + ':' + (value % 60).toString().padStart(2, '0');
function StopList({ route, onMove, onSettings, onProof }: {
  route: Route; onMove?: (index: number, previous: number) => void;
  onSettings?: (id: string, settings: Settings) => void; onProof?: (id: string) => void;
}) {
  if (!route.stops.length) return <p>Nenhuma parada confirmada.</p>;
  const locked = (index: number) => {
    const stop = route.stops[index];
    return stop.fixed || stop.parcels.every(parcel => parcel.status !== 'pending');
  };
  return <ol className="stops">{route.stops.map((stop, index) => {
    const previous = route.stops.findLastIndex((_, position) => position < index && !locked(position));
    const finished = stop.parcels.every(parcel => parcel.status !== 'pending');
    return <li key={stop.id}>
    <span className="stop-index">{index + 1}</span>
    <div><strong>{stop.address}</strong><div className="stop-detail">
      {stop.fixed && 'Parada fixada · '}{stop.window && stop.window.map(formatTime).join('–') + ' · '}
      {stop.service} min no local
    </div>
    {stop.parcels.map(parcel => <div key={parcel.id} className="parcel"><span>{parcel.tracking}</span>
      <span className={'status ' + parcel.status}>{statuses[parcel.status]}{parcel.proof && ' · foto recebida'}</span>
      {parcel.proof && parcel.eventId && onProof && <button className="secondary" onClick={() => onProof(parcel.eventId!)}>Ver foto</button>}
      {parcel.status === 'attempted' && parcel.lastNote && <span className="occurrence">{parcel.lastNote}</span>}
    </div>)}
    {onSettings && !finished && <details><summary>Editar restrições</summary>
      <form className="planning" key={route.revision} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const toMinute = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
        const start = String(form.get('start')), end = String(form.get('end'));
        if (Boolean(start) !== Boolean(end)) {
          const field = event.currentTarget.querySelector<HTMLInputElement>(start ? '[name=end]' : '[name=start]');
          field?.setCustomValidity('Preencha os dois limites da janela.');
          field?.reportValidity();
          field?.setCustomValidity('');
          return;
        }
        onSettings(stop.id, { fixed: form.has('fixed'), service: Number(form.get('service')), window: start ? [toMinute(start), toMinute(end)] : null });
      }}>
        <label>Fixar parada<input type="checkbox" name="fixed" defaultChecked={stop.fixed} /></label>
        <label>Duração (min)<input name="service" type="number" min="0" max="180" required defaultValue={stop.service} /></label>
        <label>Janela de<input name="start" type="time" defaultValue={stop.window ? formatTime(stop.window[0]) : ''} /></label>
        <label>Janela até<input name="end" type="time" defaultValue={stop.window ? formatTime(stop.window[1]) : ''} /></label>
        <button>Salvar restrições</button>
      </form>
    </details>}
    </div>
    {onMove && previous >= 0 && !locked(index) &&
      <button className="secondary" onClick={() => onMove(index, previous)}>Subir</button>}
  </li>; })}</ol>;
}

createRoot(document.getElementById('root')!).render(<App />);
