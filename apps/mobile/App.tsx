import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator, AppState, Image, Linking, Platform, Pressable, ScrollView,
  StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import NetInfo from '@react-native-community/netinfo';
import { extractTextFromImage, isSupported } from 'expo-text-extractor';
import {
  ApiError, createApi, fields, formatClock, json, parseLabel, requiredFields, sampleLines, statuses,
  type Candidate, type Label, type Parcel, type Plan, type Point, type Receipt, type Route,
} from '@dispatch/contracts';
import { openStorage, type QueuedDelivery, type Storage } from './storage';

const demo = process.env.EXPO_PUBLIC_DEMO === '1';
const base = process.env.EXPO_PUBLIC_API_URL ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://127.0.0.1:8000');
const uploadUnavailable = 'Servidor indisponível. A fila permanece guardada neste aparelho.';
const routeUnavailable = 'Não foi possível atualizar. A rota salva permanece disponível.';
type Tab = 'Minha rota' | 'Etiqueta' | 'Carga';
type Scan = 'label' | 'load';
type Attempt = { parcel: Parcel; status: 'delivered' | 'attempted'; note: string; uri?: string };

export default function App() {
  const [token, setToken] = useState(demo ? 'demo-curitiba' : '');
  const [credential, setCredential] = useState('');
  return <SafeAreaProvider><SafeAreaView style={styles.safe}>
    {token ? <Driver key={token} token={token} /> : <View style={styles.page}>
      <Text style={styles.title}>Last Mile Dispatch</Text>
      <Text style={styles.text}>Informe a chave da sua conta.</Text>
      <Input label="Chave da conta" value={credential} onChange={setCredential} secure />
      <Button title="Abrir operação" disabled={!credential.trim()} onPress={() => setToken(credential.trim())} />
    </View>}
  </SafeAreaView></SafeAreaProvider>;
}

function Driver({ token }: { token: string }) {
  const request = useCallback(createApi(base, token), [token]);
  const [store, setStore] = useState<Storage>();
  const [route, setRoute] = useState<Route>();
  const [queued, setQueued] = useState<QueuedDelivery[]>([]);
  const [localDrafts, setLocalDrafts] = useState<Awaited<ReturnType<Storage['drafts']>>>([]);
  const [receipts, setReceipts] = useState(0);
  const [tab, setTab] = useState<Tab>('Minha rota');
  const [online, setOnline] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const syncLock = useRef(false);
  const [proposal, setProposal] = useState<Plan>();
  const [label, setLabel] = useState<Label>(parseLabel([]));
  const scannedCode = useRef('');
  const [photoRequired, setPhotoRequired] = useState(false);
  const [preview, setPreview] = useState<string>();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidate, setCandidate] = useState<string>();
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [attempt, setAttempt] = useState<Attempt>();
  const [scan, setScan] = useState<Scan>();
  const lastScan = useRef('');
  const [loadCode, setLoadCode] = useState('');
  const [permission, askPermission] = useCameraPermissions();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const recording = !!attempt;

  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [tab, recording, scan]);

  useEffect(() => {
    let active = true;
    void openStorage(base, token).then(async storage => {
      const [saved, pending, drafts, count] = await Promise.all([
        storage.route(), storage.queued(), storage.drafts(), storage.countReceipts(),
      ]);
      if (active) {
        setRoute(saved); setQueued(pending); setLocalDrafts(drafts); setReceipts(count); setStore(storage);
      }
    }).catch(() => { if (active) setNotice('Não foi possível abrir o armazenamento local.'); });
    return () => { active = false; };
  }, [token]);
  useEffect(() => NetInfo.addEventListener(state => {
    setOnline(state.isConnected === true);
  }), []);

  const cache = useCallback(async (storage: Storage, incoming: Route) => {
    await storage.saveRoute(incoming);
    setRoute(current => current && current.revision > incoming.revision ? current : incoming);
  }, []);

  const sync = useCallback(async () => {
    if (!store || !online || syncLock.current) return;
    syncLock.current = true;
    try {
      for (const job of await store.queued()) {
        const form = new FormData();
        form.append('event', JSON.stringify(job.event));
        if (job.uri) {
          form.append('photo', new File(job.uri), 'proof.jpg');
        }
        try {
          const result = await request<Receipt>('/deliveries', { method: 'POST', body: form });
          await store.acknowledge(job, result);
          setRoute(await store.route());
          if (result.conflict) setNotice('Comprovante recebido. A alteração da rota foi sinalizada no painel.');
        } catch (error) {
          if (error instanceof ApiError) {
            await store.markError(job, error.message);
            if (error.status === 401) break;
          } else {
            setNotice(uploadUnavailable);
            break;
          }
        }
      }
      const remaining = await store.queued();
      setQueued(remaining);
      setReceipts(await store.countReceipts());
      await cache(store, await request<Route>('/route'));
      if (!remaining.length) {
        setNotice(current => current === uploadUnavailable || current === routeUnavailable ? '' : current);
      }
    } catch (error) {
      setNotice(error instanceof ApiError ? error.message : routeUnavailable);
    } finally { syncLock.current = false; }
  }, [store, online, request, cache]);

  useEffect(() => {
    if (!store || !online) return;
    void sync();
    const timer = setInterval(() => { void sync(); }, 10000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void sync(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [store, online, sync]);

  async function run(action: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setNotice('');
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Não foi possível concluir.'); }
    finally { actionLock.current = false; setBusy(false); }
  }

  async function picture(camera: boolean, crop: boolean) {
    if (camera && !(await Picker.requestCameraPermissionsAsync()).granted) {
      throw new Error('Permita o acesso à câmera nas configurações.');
    }
    const options: Picker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: crop, quality: 0.85 };
    const result = camera ? await Picker.launchCameraAsync(options) : await Picker.launchImageLibraryAsync(options);
    return result.canceled ? undefined : result.assets[0];
  }

  function updateLabel(incoming: Label) {
    setLabel(incoming); setCandidate(undefined); setCandidates([]); setLatitude(''); setLongitude('');
  }

  function resetLabel(incoming = parseLabel([]), requirePhoto = false) {
    scannedCode.current = '';
    updateLabel(incoming);
    setPreview(undefined);
    setPhotoRequired(requirePhoto);
  }

  async function capture(camera: boolean) {
    const selected = await picture(camera, true);
    if (!selected) return;
    const { uri } = selected;
    const started = performance.now();
    setPreview(uri);
    updateLabel(parseLabel([], scannedCode.current));
    try {
      if (!isSupported) throw new Error('OCR indisponível neste build.');
      const lines = await extractTextFromImage(uri);
      updateLabel(parseLabel(lines, scannedCode.current));
      const timing = demo ? ' OCR: ' + Math.round(performance.now() - started) + ' ms após edição da imagem.' : '';
      setNotice((lines.length ? 'Revise todos os campos lidos antes de confirmar.' : 'Nenhum texto lido. Preencha os dados manualmente.') + timing);
    } catch {
      setNotice('OCR indisponível nesta imagem. Preencha os campos manualmente.');
    }
  }

  async function saveLabel(draft: boolean) {
    if (!store) return;
    const normalized = { ...label, tracking: label.tracking.trim().toUpperCase() };
    if (!normalized.tracking) throw new Error('Informe o rastreio antes de guardar.');
    if (draft || !online) {
      await store.saveDraft({ label: normalized, photoRequired });
      setLocalDrafts(await store.drafts());
      resetLabel();
      setNotice('Rascunho guardado neste aparelho. Confirme o endereço quando estiver online.');
      return;
    }
    if (requiredFields.some(field => !normalized[field].trim())) throw new Error('Preencha os campos obrigatórios.');
    let point: Point | undefined;
    if (!candidate && longitude.trim() && latitude.trim()) {
      point = [Number(longitude), Number(latitude)];
      if (point.some(value => !Number.isFinite(value))) throw new Error('Informe coordenadas decimais válidas.');
    }
    if (!candidate && !point) throw new Error('Selecione um endereço ou informe as coordenadas.');
    const saved = await request<Route>('/parcels', json({ label: normalized, candidateId: candidate, point, photoRequired }));
    await cache(store, saved);
    await store.removeDraft(normalized.tracking);
    setLocalDrafts(await store.drafts());
    resetLabel();
    setTab('Minha rota');
    setNotice('Pacote adicionado à rota.');
  }

  async function markLoaded(value: string) {
    if (!store || !online) throw new Error('A conferência requer conexão.');
    if (!value.trim()) throw new Error('Informe um código.');
    await cache(store, await request<Route>('/loading/' + encodeURIComponent(value.trim()), { method: 'POST' }));
    setLoadCode('');
    setNotice('Pacote conferido.');
  }

  async function startScan(mode: Scan) {
    if (!(permission?.granted || (await askPermission()).granted)) throw new Error('Permita o acesso à câmera.');
    lastScan.current = '';
    setScan(mode);
  }

  async function record() {
    if (!store || !route || !attempt) return;
    if (attempt.parcel.photoRequired && !attempt.uri) throw new Error('Este pacote exige foto.');
    if (attempt.status === 'attempted' && !attempt.note.trim()) throw new Error('Informe o motivo da tentativa.');
    await store.enqueue({
      id: randomUUID(), parcelId: attempt.parcel.id, revision: route.planningRevision, status: attempt.status,
      note: attempt.note.trim(), occurredAt: new Date().toISOString(),
    }, attempt.uri);
    setQueued(await store.queued());
    setAttempt(undefined);
    setNotice('Registro guardado neste aparelho.');
    void sync();
  }

  async function captureProof(camera: boolean) {
    if (!attempt) return;
    const selected = await picture(camera, false);
    if (!selected) return;
    const context = ImageManipulator.manipulate(selected.uri);
    if (Math.max(selected.width, selected.height) > 1920) {
      context.resize(selected.width >= selected.height ? { width: 1920 } : { height: 1920 });
    }
    const image = await context.renderAsync();
    const jpeg = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
    setAttempt({ ...attempt, uri: jpeg.uri });
  }

  const queuedIds = new Set(queued.map(job => job.event.parcelId));
  const failedCount = queued.filter(job => job.error).length;
  const waitingCount = queued.length - failedCount;
  const parcels = route?.stops.flatMap(stop => stop.parcels) ?? [];
  const next = route?.stops.find(stop => stop.parcels.some(parcel => parcel.status === 'pending' && !queuedIds.has(parcel.id)));
  const completed = parcels.filter(parcel => parcel.status !== 'pending' || queuedIds.has(parcel.id)).length;
  const draftRows = [...localDrafts, ...(route?.drafts ?? []).filter(draft =>
    !localDrafts.some(local => local.label.tracking === draft.tracking)).map(item => ({ label: item, photoRequired: false }))];

  if (scan) return <View style={styles.safe}>
    <CameraView style={styles.camera} barcodeScannerSettings={{ barcodeTypes: ['code128', 'code39', 'ean13', 'qr', 'itf14'] }}
      onBarcodeScanned={({ data }) => {
        if (actionLock.current || data === lastScan.current) return;
        lastScan.current = data;
        if (scan === 'label') setScan(undefined);
        void run(async () => {
          if (scan === 'load') await markLoaded(data);
          else {
            scannedCode.current = data.trim();
            setLabel(current => ({ ...current, tracking: scannedCode.current }));
          }
        });
      }} />
    <View style={styles.page}>
      {scan === 'load' && <Text style={styles.text}>{parcels.filter(parcel => parcel.loaded).length} de {parcels.length} pacotes conferidos</Text>}
      {notice !== '' && <Text style={styles.notice}>{notice}</Text>}
      <Button title={scan === 'load' ? 'Encerrar conferência' : 'Cancelar leitura'} onPress={() => setScan(undefined)} />
    </View>
  </View>;

  return <>
    <View style={styles.header}>
      <View><Text style={styles.brand}>LAST MILE DISPATCH</Text><Text style={styles.title}>{tab}</Text></View>
      <Text style={styles.connection}>{online ? 'Rede disponível' : 'Sem conexão'}</Text>
    </View>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
      {!store && !notice && <ActivityIndicator />}
      {attempt ? <View style={styles.card}>
        <Text style={styles.heading}>Registrar baixa</Text>
        <Text style={styles.text}>{attempt.parcel.tracking} · use com o veículo parado</Text>
        <View style={styles.row}>
          <Button title="Entregue" variant={attempt.status === 'delivered' ? 'primary' : 'secondary'}
            onPress={() => setAttempt({ ...attempt, status: 'delivered' })} />
          <Button title="Tentativa sem sucesso" variant={attempt.status === 'attempted' ? 'primary' : 'secondary'}
            onPress={() => setAttempt({ ...attempt, status: 'attempted' })} />
        </View>
        <Input label={attempt.status === 'attempted' ? 'Motivo obrigatório' : 'Observação'} value={attempt.note}
          onChange={note => setAttempt({ ...attempt, note })} />
        {attempt.uri && <Image source={{ uri: attempt.uri }} style={styles.photo} resizeMode="contain" />}
        <Button title={attempt.uri ? 'Refazer foto' : attempt.parcel.photoRequired ? 'Fotografar comprovante (obrigatório)' : 'Fotografar comprovante'}
          disabled={busy} onPress={() => run(() => captureProof(true))} />
        {demo && <Button title="Importar foto fictícia" disabled={busy} variant="secondary"
          onPress={() => run(() => captureProof(false))} />}
        <Button title="Guardar registro" disabled={busy} onPress={() => run(record)} />
        <Button title="Cancelar" variant="secondary" disabled={busy} onPress={() => setAttempt(undefined)} />
      </View> : tab === 'Minha rota' ? <>
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>PRÓXIMA PARADA</Text>
          <Text style={styles.heroTitle}>{next?.address ?? (route ? 'Nenhuma parada pendente' : 'Baixe sua rota')}</Text>
          {next && <Text style={styles.heroLabel}>
            {next.parcels.slice(0, 3).map(parcel => parcel.tracking).join(' · ')}
            {next.parcels.length > 3 && ' · +' + (next.parcels.length - 3)}
          </Text>}
          <Text style={styles.heroLabel}>{completed} de {parcels.length} pacotes registrados · {route ? 'Rota salva' : 'Sem rota salva'}</Text>
          {next && <Button title="Abrir navegação" variant="secondary" onPress={() => run(async () => {
            const [lon, lat] = next.point;
            const native = Platform.OS === 'android' ? 'geo:0,0?q=' + lat + ',' + lon : 'maps://?daddr=' + lat + ',' + lon;
            try { await Linking.openURL(native); }
            catch { await Linking.openURL('https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lon); }
          })} />}
        </View>
        <View style={styles.card}>
          <Text style={styles.heading}>Sincronização</Text>
          <Text style={styles.text}>{receipts} {receipts === 1 ? 'sincronizado' : 'sincronizados'} · {waitingCount} {waitingCount === 1 ? 'pendente' : 'pendentes'} · {failedCount} com erro</Text>
          {queued.filter(job => job.error).map(job => <Text key={job.event.id} style={styles.notice}>
            {parcels.find(parcel => parcel.id === job.event.parcelId)?.tracking ?? 'Entrega'}: {job.error}
          </Text>)}
          <Button title="Baixar rota / sincronizar" variant="secondary" disabled={!online || !store || busy} onPress={() => run(sync)} />
        </View>
        {route && <View style={styles.card}>
          <Text style={styles.heading}>Sequência da rota</Text>
          <Button title="Otimizar paradas" disabled={!online || busy || !route.stops.length} onPress={() => run(async () => {
            setProposal(await request<Plan>('/route/plan', json({})));
          })} />
          {proposal && <>
            <Text style={styles.text}>Original: {proposal.original.minutes} min / {proposal.original.kilometers} km</Text>
            <Text style={styles.text}>Sugestão: {proposal.suggested.minutes} min / {proposal.suggested.kilometers} km</Text>
            <Text style={styles.text}>Economia estimada: {Math.round((proposal.original.minutes - proposal.suggested.minutes) * 100) / 100} min de deslocamento</Text>
            <Text style={styles.text}>{proposal.source} · janelas, duração e posições fixadas</Text>
            {!!proposal.suggested.violations.length && <Text style={styles.notice}>Janelas não atendidas: {proposal.suggested.violations.map(id => route.stops.find(stop => stop.id === id)?.address ?? id).join('; ')}</Text>}
            <Button title="Aplicar sugestão" disabled={busy || route.revision !== proposal.revision} onPress={() => run(async () => {
              if (!store) return;
              await cache(store, await request<Route>('/route/order', json({ revision: proposal.revision, order: proposal.order }, 'PUT')));
              setProposal(undefined);
            })} />
          </>}
          {route.stops.map((stop, index) => <View key={stop.id} style={styles.stop}>
            <Text style={styles.heading}>{index + 1}. {stop.address}</Text>
            <Text style={styles.text}>{stop.fixed ? 'Fixada · ' : ''}
              {stop.window && stop.window.map(formatClock).join('–') + ' · '}
              {stop.service} min no local
            </Text>
            {stop.parcels.map(parcel => <View key={parcel.id} style={styles.parcel}>
              <Text style={styles.text}>{parcel.tracking} · {queuedIds.has(parcel.id) ? 'Na fila' : statuses[parcel.status]}</Text>
              {!queuedIds.has(parcel.id) && parcel.status !== 'delivered' && <Button
                title="Registrar entrega ou tentativa" variant="secondary"
                onPress={() => setAttempt({ parcel, status: 'delivered', note: '' })} />}
            </View>)}
          </View>)}
        </View>}
      </> : tab === 'Etiqueta' ? <View style={styles.card}>
        <Text style={styles.heading}>Revisar etiqueta</Text>
        <Text style={styles.text}>Use com o veículo parado. Confira também os campos preenchidos pelo OCR.</Text>
        <View style={styles.row}>
          <Button title={preview ? 'Refazer foto' : 'Fotografar'} disabled={busy} onPress={() => run(() => capture(true))} />
          <Button title="Importar e recortar" variant="secondary" disabled={busy} onPress={() => run(() => capture(false))} />
          <Button title="Ler código" variant="secondary" disabled={busy} onPress={() => run(() => startScan('label'))} />
          {demo && <Button title="Usar etiqueta fictícia" variant="secondary" onPress={() => resetLabel(parseLabel(sampleLines))} />}
        </View>
        {preview && <Image source={{ uri: preview }} style={styles.photo} resizeMode="contain" />}
        {Object.entries(fields).map(([key, name]) => {
          const field = key as keyof Label;
          const missing = requiredFields.includes(field) && !label[field].trim();
          const uncertain = field === 'postalCode' && label.postalCode !== '' && !/^\d{5}-?\d{3}$/.test(label.postalCode.trim());
          return <Input key={field} label={name + (missing ? ' · obrigatório' : uncertain ? ' · conferir formato' : '')}
            value={label[field]} invalid={missing || uncertain}
            onChange={value => {
              setLabel(current => ({ ...current, [field]: value }));
              if (field !== 'tracking' && field !== 'recipient') {
                setCandidate(undefined); setCandidates([]); setLatitude(''); setLongitude('');
              }
            }} />;
        })}
        <View style={styles.row}><Text style={styles.text}>Exigir foto na baixa</Text><Switch value={photoRequired} onValueChange={setPhotoRequired} /></View>
        <Button title="Buscar endereço" variant="secondary" disabled={!online || busy} onPress={() => run(async () => {
          const matches = await request<Candidate[]>('/geocode?' + new URLSearchParams({
            street: label.street, city: label.city, number: label.number, postalCode: label.postalCode,
          }));
          setCandidates(matches); setCandidate(undefined);
          setNotice(matches.length ? 'Selecione o endereço correto.' : 'Sem resultados. Edite o endereço, informe coordenadas ou guarde como rascunho.');
        })} />
        {candidates.map(item => <Button key={item.id} title={item.label + (candidate === item.id ? ' ✓' : '')}
          variant={candidate === item.id ? 'primary' : 'secondary'} onPress={() => setCandidate(item.id)} />)}
        <Input label="Latitude manual" value={latitude} onChange={value => { setLatitude(value); setCandidate(undefined); }} />
        <Input label="Longitude manual" value={longitude} onChange={value => { setLongitude(value); setCandidate(undefined); }} />
        <Button title="Confirmar e adicionar à rota" disabled={!online || !store || busy} onPress={() => run(() => saveLabel(false))} />
        <Button title="Guardar rascunho" variant="secondary" disabled={!store || busy} onPress={() => run(() => saveLabel(true))} />
        {draftRows.map(draft => <Button key={draft.label.tracking} title={'Revisar ' + draft.label.tracking} variant="secondary"
          onPress={() => resetLabel(draft.label, draft.photoRequired)} />)}
      </View> : <View style={styles.card}>
        <Text style={styles.heading}>Conferência de carregamento</Text>
        <Text style={styles.text}>{parcels.filter(parcel => parcel.loaded).length} conferidos · {parcels.filter(parcel => !parcel.loaded).length} pendentes</Text>
        <Button title="Escanear pacote" disabled={!online || busy} onPress={() => run(() => startScan('load'))} />
        <Input label="Rastreio" value={loadCode} onChange={setLoadCode} />
        <Button title="Conferir código" variant="secondary" disabled={!online || busy} onPress={() => run(() => markLoaded(loadCode))} />
        {parcels.map(parcel => <Text key={parcel.id} style={styles.text}>{parcel.tracking} · {parcel.loaded ? 'Conferido' : 'Pendente'}</Text>)}
      </View>}
    </ScrollView>
    {!attempt && <View style={styles.nav}>{(['Minha rota', 'Etiqueta', 'Carga'] as const).map(item =>
      <Button key={item} title={item} variant={tab === item ? 'primary' : 'secondary'} onPress={() => { setTab(item); setNotice(''); }} />)}
    </View>}
  </>;
}

function Button({ title, onPress, disabled, variant = 'primary' }: {
  title: string; onPress: () => void; disabled?: boolean; variant?: 'primary' | 'secondary';
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, variant === 'secondary' && styles.secondary, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, variant === 'secondary' && styles.text]}>{title}</Text>
  </Pressable>;
}
function Input({ label, value, onChange, invalid, secure }: {
  label: string; value: string; onChange: (value: string) => void; invalid?: boolean; secure?: boolean;
}) {
  return <View><Text style={invalid ? styles.invalid : styles.text}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} secureTextEntry={secure}
      autoCapitalize={secure ? 'none' : 'sentences'} style={[styles.input, invalid && styles.invalidBorder]} />
  </View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f3f5ef' },
  camera: { flex: 1 },
  header: { padding: 18, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  page: { padding: 16, gap: 12 },
  title: { color: '#162b23', fontSize: 30, fontWeight: '800' },
  brand: { color: '#436850', fontSize: 11, fontWeight: '800', letterSpacing: 1.3 },
  connection: { color: '#255638', backgroundColor: '#dcecca', padding: 7, borderRadius: 10, fontSize: 12 },
  hero: { backgroundColor: '#163b2d', padding: 19, borderRadius: 16, gap: 10 },
  heroLabel: { color: '#d0e6c5', fontSize: 12, fontWeight: '700' },
  heroTitle: { color: '#fff', fontSize: 25, fontWeight: '800' },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 15, gap: 10, borderWidth: 1, borderColor: '#dce6d9' },
  heading: { color: '#162b23', fontSize: 17, fontWeight: '800' },
  text: { color: '#294739', fontSize: 14 },
  notice: { color: '#683e12', backgroundColor: '#f9ebd5', padding: 8, borderRadius: 7 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  nav: { flexDirection: 'row', justifyContent: 'space-around', gap: 5, padding: 8, backgroundColor: '#fff' },
  button: { alignSelf: 'flex-start', minHeight: 44, paddingHorizontal: 11, justifyContent: 'center', borderRadius: 8, backgroundColor: '#24523b' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  secondary: { backgroundColor: '#e7f0e2' },
  disabled: { opacity: 0.45 },
  input: { borderWidth: 1, borderColor: '#b7c4b5', borderRadius: 7, padding: 8, minHeight: 44, color: '#162b23' },
  invalid: { color: '#9b3f20', fontSize: 14 },
  invalidBorder: { borderColor: '#b36647' },
  photo: { width: '100%', height: 160, backgroundColor: '#edf1e9' },
  stop: { gap: 6, borderTopWidth: 1, borderColor: '#e4eae1', paddingTop: 10, marginTop: 5 },
  parcel: { gap: 5, paddingVertical: 4 },
});
